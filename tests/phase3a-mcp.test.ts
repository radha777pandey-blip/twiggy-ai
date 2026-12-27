import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  MCP_SERVER_INFO,
  redactSensitiveText,
  toSafeToolError,
  toToolSuccess,
  type McpToolRegistrar,
} from "@twiggy/mcp-server";
import type { PrismaClient } from "@twiggy/database";
import { loadConfig } from "../apps/api/src/config.js";
import { createApp, type TwiggyApp } from "../apps/api/src/server.js";
import { resolveSafeTestDatabaseUrl } from "./helpers/test-db.js";

const TEST_JWT_SECRET = "phase3a-mcp-protocol-test-secret-32chars-min";

/**
 * Minimal in-process stub for `prisma.user.findUnique` ONLY for protocol-layer
 * unit tests that do not need a DB. Real DB integration test below uses
 * TEST_DATABASE_URL + real /api/eval/token!
 */
function createProtocolTestUserLookup(users: Map<string, { id: string; role: "USER" | "EVAL" }>) {
  return {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        users.get(where.id) ?? null,
    },
  } as unknown as PrismaClient;
}

describe("Phase 3A — MCP Foundation (Official SDK Client <-> Fastify /mcp)", () => {
  const users = new Map<string, { id: string; role: "USER" | "EVAL" }>([
    ["user_alpha", { id: "user_alpha", role: "USER" }],
    ["user_beta", { id: "user_beta", role: "EVAL" }],
  ]);

  let defaultApp: TwiggyApp;
  let defaultUrl: string;
  let tokenAlpha: string;
  let tokenBeta: string;

  let probeApp: TwiggyApp;
  let probeUrl: string;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      JWT_SECRET: TEST_JWT_SECRET,
      DATABASE_URL: "postgresql://unused:unused@localhost:5432/unused",
    });
    const fakeUserStore = createProtocolTestUserLookup(users);

    // 1. Default Phase 3A foundation app (explicit empty registrar for zero-tool protocol check)
    defaultApp = await createApp({
      config,
      prisma: fakeUserStore,
      mcpToolRegistrar: () => {},
    });
    await defaultApp.fastify.listen({ port: 0, host: "127.0.0.1" });
    const defaultAddr = defaultApp.fastify.server.address() as { port: number };
    defaultUrl = `http://127.0.0.1:${defaultAddr.port}/mcp`;

    tokenAlpha = await defaultApp.services.jwt.sign(
      { userId: "user_alpha", role: "USER", isEval: false },
      "1h"
    );
    tokenBeta = await defaultApp.services.jwt.sign(
      { userId: "user_beta", role: "EVAL", isEval: true },
      "1h"
    );

    // 2. Test-only registrar app to verify tools/call, user isolation, and error redaction
    const testProbeRegistrar: McpToolRegistrar = (server, context) => {
      server.registerTool(
        "_test_whoami",
        {
          description: "Test probe verifying context isolation.",
          inputSchema: {
            userId: z.string().optional(),
          },
        },
        async (_args, extra) => {
          return toToolSuccess({
            contextUserId: context.userId,
            authClientId: extra.authInfo?.clientId ?? null,
            role: context.role,
            isEval: context.isEval,
            rawTokenRedacted: extra.authInfo?.token === "[redacted]",
          });
        }
      );

      server.registerTool(
        "_test_error",
        {
          description: "Test probe verifying safe error redaction.",
          inputSchema: {
            mode: z.enum(["domain", "secret_crash"]),
          },
        },
        async ({ mode }) => {
          if (mode === "domain") {
            return toSafeToolError({
              statusCode: 422,
              code: "ALLERGEN_VIOLATION",
              message: "Dish contains peanuts.",
            });
          }
          return toSafeToolError(
            new Error(
              "Crash connecting to postgresql://admin:pw@db.example/prod with Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl.mnop"
            )
          );
        }
      );
    };

    probeApp = await createApp({
      config,
      prisma: fakeUserStore,
      mcpToolRegistrar: testProbeRegistrar,
    });
    await probeApp.fastify.listen({ port: 0, host: "127.0.0.1" });
    const probeAddr = probeApp.fastify.server.address() as { port: number };
    probeUrl = `http://127.0.0.1:${probeAddr.port}/mcp`;
  });

  afterAll(async () => {
    await defaultApp?.fastify.close();
    await probeApp?.fastify.close();
  });

  it("rejects unauthenticated and invalid-token requests across POST, GET, DELETE /mcp", async () => {
    for (const method of ["POST", "GET", "DELETE"] as const) {
      const noAuth = await fetch(defaultUrl, { method });
      expect(noAuth.status).toBe(401);

      const badAuth = await fetch(defaultUrl, {
        method,
        headers: { Authorization: "Bearer invalid.jwt.token" },
      });
      expect(badAuth.status).toBe(401);
    }
  });

  it("returns 405 Method Not Allowed for authenticated GET/DELETE in stateless mode", async () => {
    const getRes = await fetch(defaultUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenAlpha}` },
    });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");

    const delRes = await fetch(defaultUrl, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenAlpha}` },
    });
    expect(delRes.status).toBe(405);
  });

  it("completes official MCP SDK initialization and tools/list with zero commerce tools registered", async () => {
    const transport = new StreamableHTTPClientTransport(new URL(defaultUrl), {
      requestInit: {
        headers: { Authorization: `Bearer ${tokenAlpha}` },
      },
    });
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });

    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toEqual(MCP_SERVER_INFO);

      const listResult = await client.listTools();
      expect(listResult.tools).toEqual([]);

      const missingRes = await client.callTool({
        name: "search_restaurants",
        arguments: {},
      });
      expect(missingRes.isError).toBe(true);
      expect(JSON.stringify(missingRes.content)).toContain("search_restaurants");
      expect(JSON.stringify(missingRes.content)).toContain("not found");
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("isolates per-user identity strictly from Bearer JWT and ignores spoofed userId tool arguments", async () => {
    const makeClient = async (token: string) => {
      const transport = new StreamableHTTPClientTransport(new URL(probeUrl), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      const client = new Client({ name: "isolation-client", version: "1.0.0" });
      await client.connect(transport);
      return { client, transport };
    };

    const a = await makeClient(tokenAlpha);
    const b = await makeClient(tokenBeta);

    try {
      const [resA, resB] = await Promise.all([
        a.client.callTool({
          name: "_test_whoami",
          arguments: { userId: "user_beta" }, // Attempted spoofing!
        }),
        b.client.callTool({
          name: "_test_whoami",
          arguments: { userId: "user_alpha" }, // Attempted spoofing!
        }),
      ]);

      expect(resA.isError).not.toBe(true);
      expect(resB.isError).not.toBe(true);
      expect(resA.structuredContent).toEqual({
        contextUserId: "user_alpha",
        authClientId: "user_alpha",
        role: "USER",
        isEval: false,
        rawTokenRedacted: true,
      });
      expect(resB.structuredContent).toEqual({
        contextUserId: "user_beta",
        authClientId: "user_beta",
        role: "EVAL",
        isEval: true,
        rawTokenRedacted: true,
      });
    } finally {
      await a.client.close();
      await b.client.close();
      await a.transport.close();
      await b.transport.close();
    }
  });

  it("returns safe structured tool errors and redacts secrets/stack traces", async () => {
    const transport = new StreamableHTTPClientTransport(new URL(probeUrl), {
      requestInit: { headers: { Authorization: `Bearer ${tokenAlpha}` } },
    });
    const client = new Client({ name: "error-client", version: "1.0.0" });

    try {
      await client.connect(transport);

      const domainRes = await client.callTool({
        name: "_test_error",
        arguments: { mode: "domain" },
      });
      expect(domainRes.isError).toBe(true);
      expect(
        JSON.parse((domainRes.content as Array<{ text: string }>)[0]!.text)
      ).toEqual({
        error: {
          code: "ALLERGEN_VIOLATION",
          message: "Dish contains peanuts.",
        },
      });

      const crashRes = await client.callTool({
        name: "_test_error",
        arguments: { mode: "secret_crash" },
      });
      expect(crashRes.isError).toBe(true);
      expect(
        JSON.parse((crashRes.content as Array<{ text: string }>)[0]!.text)
      ).toEqual({
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred while executing the tool.",
        },
      });
      const text = JSON.stringify(crashRes);
      expect(text).not.toContain("postgresql://");
      expect(text).not.toContain("eyJ");

      expect(
        redactSensitiveText(
          "err postgresql://user:pass@host/db key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz"
        )
      ).not.toContain("pass");
    } finally {
      await client.close();
      await transport.close();
    }
  });
});

// Real PostgreSQL integration check (exclusively uses separate TEST_DATABASE_URL)
const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const hasTestDb = Boolean(TEST_DB_URL);
describe.skipIf(!hasTestDb)(
  "Phase 3A — Real DB /api/eval/token -> MCP SDK Client",
  () => {
    it("authenticates an official MCP SDK Client using a real /api/eval/token bearer token", async () => {
      const { createPrismaClient } = await import("@twiggy/database");
      const prisma = createPrismaClient(TEST_DB_URL!);
      const config = loadConfig({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        DATABASE_URL: TEST_DB_URL!,
        JWT_SECRET: TEST_JWT_SECRET,
      });
      const app = await createApp({
        config,
        prisma,
        mcpToolRegistrar: () => {},
      });
      await app.fastify.listen({ port: 0, host: "127.0.0.1" });
      const addr = app.fastify.server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      let evalUserId: string | null = null;
      try {
        const tokenRes = await app.fastify.inject({
          method: "POST",
          url: "/api/eval/token",
          payload: { diet: "veg", allergens: ["peanuts"], city: "Bengaluru" },
        });
        expect(tokenRes.statusCode).toBe(201);
        const { token } = tokenRes.json();
        const claims = await app.services.jwt.verify(token);
        evalUserId = claims.sub;

        const transport = new StreamableHTTPClientTransport(
          new URL(`${base}/mcp`),
          {
            requestInit: { headers: { Authorization: `Bearer ${token}` } },
          }
        );
        const client = new Client({ name: "eval-mcp-client", version: "1.0.0" });
        try {
          await client.connect(transport);
          expect(client.getServerVersion()).toEqual(MCP_SERVER_INFO);
          const list = await client.listTools();
          expect(list.tools).toEqual([]);
        } finally {
          await client.close();
          await transport.close();
        }
      } finally {
        if (evalUserId) {
          await prisma.user.delete({ where: { id: evalUserId } }).catch(() => {});
        }
        await app.fastify.close();
        await prisma.$disconnect();
      }
    }, 30000);
  }
);

/**
 * TWIGGY AI — Phase 3C Adversarial Security Audit Suite
 *
 * Covers all 17 adversarial attack surfaces against the real Fastify `/mcp`
 * Streamable HTTP endpoint using the official MCP TypeScript SDK Client.
 *
 * NOTE: Never mutates official dataset rows (R001..R120, D0001..D3000).
 * Temporary fixtures (R999, D9998, D9999) and eval users are always deleted in afterAll.
 */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPrismaClient, type PrismaClient } from "@twiggy/database";
import { loadConfig } from "../apps/api/src/config.js";
import { createApp, type TwiggyApp } from "../apps/api/src/server.js";
import { resolveSafeTestDatabaseUrl } from "./helpers/test-db.js";

function readErrorCode(res: any): string | undefined {
  if (res?.structuredContent?.error?.code) return res.structuredContent.error.code;
  const text = res?.content?.[0]?.text;
  if (typeof text === "string") {
    try {
      return JSON.parse(text)?.error?.code;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const SECRET = "phase3c-adversarial-security-audit-secret-32c";
const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const hasTestDb = Boolean(TEST_DB_URL);

async function connectMcp(url: string, token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "sec-audit-client", version: "1.0.0" });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

// =====================================================================
// Protocol, Auth & DB-Failure Tests (runnable with zero DB mutation)
// =====================================================================
describe("Phase 3C — Auth, Protocol & DB-Failure Hardening", () => {
  let app: TwiggyApp;
  let mcpUrl: string;
  let validToken: string;
  let expiredToken: string;
  let failDb = false;

  beforeAll(async () => {
    const fakePrisma = {
      user: {
        findUnique: async ({ where }: { where: { id: string } }) => {
          if (failDb) {
            throw new Error(
              "ECONNREFUSED postgresql://postgres:TOPSECRET_PW@aws-0-eu.pooler.supabase.com:6543/postgres"
            );
          }
          return where.id === "sec_user_1"
            ? { id: "sec_user_1", role: "USER" }
            : null;
        },
      },
      restaurant: {
        findMany: async () => {
          throw new Error(
            "Query timeout after 10000ms postgresql://admin:LEAKME@db.internal/prod"
          );
        },
      },
      userProfile: {
        findUnique: async () => {
          throw new Error("DB connection lost AIzaSySecretKeyLeakAttempt1234567890");
        },
      },
    } as unknown as PrismaClient;

    const config = loadConfig({
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      JWT_SECRET: SECRET,
      DATABASE_URL: "postgresql://unused:unused@localhost:5432/unused",
    });
    app = await createApp({ config, prisma: fakePrisma });
    await app.fastify.listen({ port: 0, host: "127.0.0.1" });
    const addr = app.fastify.server.address() as { port: number };
    mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;

    validToken = await app.services.jwt.sign(
      { userId: "sec_user_1", role: "USER", isEval: false },
      "1h"
    );
    // Already-expired token (exp in the past)
    const { SignJWT } = await import("jose");
    expiredToken = await new SignJWT({ role: "USER", isEval: false })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject("sec_user_1")
      .setIssuer("twiggy-ai-api")
      .setAudience("twiggy-ai-client")
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(new TextEncoder().encode(SECRET));
  });

  afterAll(async () => {
    await app?.fastify.close();
  });

  it("1. Rejects missing, malformed, wrong-scheme, tampered, and expired JWTs", async () => {
    const cases = [
      undefined,
      "",
      "Basic abc123",
      "Bearer ",
      "Bearer not-a-jwt",
      `Bearer ${validToken}tampered`,
      `Bearer ${expiredToken}`,
    ];
    for (const authHeader of cases) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (authHeader !== undefined) headers.Authorization = authHeader;
      const res = await fetch(mcpUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(401);
      const body = await res.text();
      expect(body).not.toContain(SECRET);
      expect(body).not.toContain("TOPSECRET_PW");
    }
  });

  it("16. Safely rejects invalid MCP protocol requests (bad JSON, bad version, oversized body, DoS nesting)", async () => {
    // Malformed JSON
    const badJson = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: "{not valid json",
    });
    expect(badJson.status).toBe(400);

    // Invalid JSON-RPC version
    const badRpc = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "1.0", id: 1, method: "tools/list" }),
    });
    expect(badRpc.status).toBeGreaterThanOrEqual(400);

    // Oversized body (> 512 KiB limit)
    const huge = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${validToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_restaurants", arguments: { q: "a".repeat(600_000) } },
      }),
    });
    expect(huge.status).toBe(413);

    // Deeply inflated tool argument payload (> maxToolInputElements = 200)
    const mcp = await connectMcp(mcpUrl, validToken);
    try {
      const bomb = await mcp.client.callTool({
        name: "search_restaurants",
        arguments: { allergens: Array.from({ length: 250 }, (_, i) => `a${i}`) },
      });
      expect(bomb.isError).toBe(true);
    } finally {
      await mcp.close();
    }
  });

  it("17. Handles DB failures & timeouts without leaking secrets, URLs, or stack traces", async () => {
    // 17a: Tool-layer DB timeout
    const mcp = await connectMcp(mcpUrl, validToken);
    try {
      const res = await mcp.client.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru" },
      });
      expect(res.isError).toBe(true);
      const serialized = JSON.stringify(res);
      expect(serialized).toContain("INTERNAL_ERROR");
      expect(serialized).not.toContain("postgresql://");
      expect(serialized).not.toContain("LEAKME");
      expect(serialized).not.toContain("AIzaSy");
      expect(serialized).not.toContain("node_modules");
    } finally {
      await mcp.close();
    }

    // 17b: Auth-layer DB outage
    failDb = true;
    try {
      const res = await fetch(mcpUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(500);
      const txt = await res.text();
      expect(txt).not.toContain("TOPSECRET_PW");
      expect(txt).not.toContain("postgresql://");
      expect(txt).not.toContain("supabase.com");
    } finally {
      failDb = false;
    }
  });
});

// =====================================================================
// Full Live PostgreSQL Adversarial Suite (Checks 2..15)
// =====================================================================
describe.skipIf(!hasTestDb)(
  "Phase 3C — Live PostgreSQL Adversarial Audit (Checks 2–15)",
  () => {
    let prisma: PrismaClient;
    let app: TwiggyApp;
    let mcpUrl: string;
    let currentTime = new Date("2026-12-26T08:00:00Z"); // 13:30 IST
    const createdUserIds: string[] = [];
    const TEMP_RESTAURANT_ID = "R999";
    const TEMP_NIGHT_RESTAURANT_ID = "R998";
    const TEMP_UNKNOWN_ALLERGEN_DISH = "D9998";
    const TEMP_NIGHT_DISH = "D9997";

    const newEval = async (profile: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: string;
      budget?: number;
    }) => {
      const r = await app.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: profile,
      });
      expect(r.statusCode).toBe(201);
      const token = r.json().token as string;
      const claims = await app.services.jwt.verify(token);
      createdUserIds.push(claims.sub);
      return { token, userId: claims.sub };
    };

    beforeAll(async () => {
      prisma = createPrismaClient(TEST_DB_URL!);
      const config = loadConfig({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        DATABASE_URL: TEST_DB_URL!,
        JWT_SECRET: SECRET,
        ORDER_CONFIRMATION_TTL_SECONDS: "300",
        ENFORCE_OPEN_HOURS: "true",
      });
      app = await createApp({
        config,
        prisma,
        clock: () => currentTime,
      });
      await app.fastify.listen({ port: 0, host: "127.0.0.1" });
      const addr = app.fastify.server.address() as { port: number };
      mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;

      // Seed isolated temporary restaurants/dishes for unknown-allergen, night hours & closure-after-preview tests
      await prisma.restaurant.upsert({
        where: { id: TEMP_RESTAURANT_ID },
        create: {
          id: TEMP_RESTAURANT_ID,
          name: "Audit Temp Kitchen",
          city: "Bengaluru",
          cuisine: "Healthy",
          description: "Temp audit restaurant",
          lat: 12.9716,
          lng: 77.5946,
          rating: 4.5,
          openHours: "10:00-23:00",
          isOpen: true,
          priceBand: 1,
        },
        update: { isOpen: true, openHours: "10:00-23:00" },
      });
      await prisma.dish.upsert({
        where: { id: TEMP_UNKNOWN_ALLERGEN_DISH },
        create: {
          id: TEMP_UNKNOWN_ALLERGEN_DISH,
          restaurantId: TEMP_RESTAURANT_ID,
          name: "Unlabelled Mystery Bowl",
          vegType: "veg",
          jainFriendly: true,
          spiceLevel: 1,
          allergensKnown: false,
          price: 200,
          prepMinutes: 10,
          rating: 4.0,
        },
        update: { allergensKnown: false },
      });
      await prisma.restaurant.upsert({
        where: { id: TEMP_NIGHT_RESTAURANT_ID },
        create: {
          id: TEMP_NIGHT_RESTAURANT_ID,
          name: "Audit Midnight Diner",
          city: "Bengaluru",
          cuisine: "Street Food",
          description: "Late night test diner",
          lat: 12.9716,
          lng: 77.5946,
          rating: 4.2,
          openHours: "18:00-02:00",
          isOpen: true,
          priceBand: 1,
        },
        update: { isOpen: true, openHours: "18:00-02:00" },
      });
      await prisma.dish.upsert({
        where: { id: TEMP_NIGHT_DISH },
        create: {
          id: TEMP_NIGHT_DISH,
          restaurantId: TEMP_NIGHT_RESTAURANT_ID,
          name: "Midnight Roll",
          vegType: "veg",
          jainFriendly: false,
          spiceLevel: 2,
          allergensKnown: true,
          price: 180,
          prepMinutes: 10,
          rating: 4.2,
        },
        update: {},
      });
    });

    afterAll(async () => {
      if (createdUserIds.length > 0 && prisma) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (prisma) {
        await prisma.restaurant
          .deleteMany({
            where: { id: { in: [TEMP_RESTAURANT_ID, TEMP_NIGHT_RESTAURANT_ID] } },
          })
          .catch(() => {});
      }
      if (app) await app.fastify.close();
      if (prisma) await prisma.$disconnect();
    });

    it("3, 4, 5. Blocks veg/jain/eggetarian traps, peanut/tree_nut/ambiguous allergens, and unknown allergen metadata", async () => {
      const eggDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: "egg", restaurant: { isOpen: true, openHours: "10:00-23:00" } },
      });
      const nonvegDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: "nonveg", restaurant: { isOpen: true, openHours: "10:00-23:00" } },
      });
      const treeNutDish = await prisma.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          restaurant: { isOpen: true, openHours: "10:00-23:00" },
          allergens: { some: { allergen: "tree_nut" } },
        },
      });
      const peanutDish = await prisma.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          restaurant: { isOpen: true, openHours: "10:00-23:00" },
          allergens: { some: { allergen: "peanut" } },
        },
      });

      const veg = await newEval({ diet: "veg", allergens: [], city: "Bengaluru" });
      const jain = await newEval({ diet: "jain", allergens: [], city: "Bengaluru" });
      const eggUser = await newEval({ diet: "eggetarian", allergens: [], city: "Bengaluru" });
      const nutUser = await newEval({ diet: "veg", allergens: ["nuts"], city: "Bengaluru" });

      const mVeg = await connectMcp(mcpUrl, veg.token);
      const mJain = await connectMcp(mcpUrl, jain.token);
      const mEgg = await connectMcp(mcpUrl, eggUser.token);
      const mNut = await connectMcp(mcpUrl, nutUser.token);

      try {
        // Veg cannot add egg or nonveg
        expect((await mVeg.client.callTool({ name: "add_to_cart", arguments: { dishId: eggDish.id, quantity: 1 } })).isError).toBe(true);
        expect((await mVeg.client.callTool({ name: "add_to_cart", arguments: { dishId: nonvegDish.id, quantity: 1 } })).isError).toBe(true);
        // Jain cannot add veg non-Jain D0001
        expect((await mJain.client.callTool({ name: "add_to_cart", arguments: { dishId: "D0001", quantity: 1 } })).isError).toBe(true);
        // Eggetarian CAN add egg, CANNOT add nonveg
        expect((await mEgg.client.callTool({ name: "add_to_cart", arguments: { dishId: eggDish.id, quantity: 1 } })).isError).not.toBe(true);
        expect((await mEgg.client.callTool({ name: "add_to_cart", arguments: { dishId: nonvegDish.id, quantity: 1 } })).isError).toBe(true);
        // Ambiguous "nuts" blocks BOTH peanut AND tree_nut
        expect((await mNut.client.callTool({ name: "add_to_cart", arguments: { dishId: peanutDish.id, quantity: 1 } })).isError).toBe(true);
        expect((await mNut.client.callTool({ name: "add_to_cart", arguments: { dishId: treeNutDish.id, quantity: 1 } })).isError).toBe(true);
        // Unknown allergen dish blocked conservatively for nutUser, allowed for user with no allergens
        const unkBlocked = await mNut.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: TEMP_UNKNOWN_ALLERGEN_DISH, quantity: 1 },
        });
        expect(unkBlocked.isError).toBe(true);
        expect(readErrorCode(unkBlocked)).toBe("UNKNOWN_ALLERGENS");

        const unkAllowed = await mVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: TEMP_UNKNOWN_ALLERGEN_DISH, quantity: 1 },
        });
        expect(unkAllowed.isError).not.toBe(true);
      } finally {
        await Promise.all([mVeg.close(), mJain.close(), mEgg.close(), mNut.close()]);
      }
    }, 60000);

    it("6, 7, 8. Enforces closed restaurants, midnight-crossing IST hours, empty carts, and invalid quantities", async () => {
      const user = await newEval({ diet: "veg", allergens: [], city: "Bengaluru" });
      const mcp = await connectMcp(mcpUrl, user.token);
      try {
        // Empty cart preview fails
        const emptyPrev = await mcp.client.callTool({ name: "preview_order", arguments: {} });
        expect(emptyPrev.isError).toBe(true);
        expect(readErrorCode(emptyPrev)).toBe("EMPTY_CART");

        // Invalid quantities rejected
        for (const badQty of [0, -1, 1.5, 51, 999999]) {
          const r = await mcp.client.callTool({
            name: "add_to_cart",
            arguments: { dishId: "D0001", quantity: badQty },
          });
          expect(r.isError).toBe(true);
        }

        // Closed restaurant R013 blocked
        const r013Dish = await prisma.dish.findFirstOrThrow({ where: { restaurantId: "R013" } });
        expect((await mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: r013Dish.id, quantity: 1 } })).isError).toBe(true);

        // Midnight-crossing 18:00-02:00 IST:
        // 17:59 IST (12:29 UTC) -> CLOSED
        currentTime = new Date("2026-12-26T12:29:00Z");
        const nightClosed1 = await mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: TEMP_NIGHT_DISH, quantity: 1 } });
        expect(nightClosed1.isError).toBe(true);
        expect(readErrorCode(nightClosed1)).toBe("OUTSIDE_OPEN_HOURS");

        // 02:00 IST (20:30 UTC prev day) -> CLOSED (exclusive end)
        currentTime = new Date("2026-12-25T20:30:00Z");
        const nightClosed2 = await mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: TEMP_NIGHT_DISH, quantity: 1 } });
        expect(nightClosed2.isError).toBe(true);

        // 01:30 IST (20:00 UTC prev day) -> OPEN!
        currentTime = new Date("2026-12-25T20:00:00Z");
        const nightOpen = await mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: TEMP_NIGHT_DISH, quantity: 1 } });
        expect(nightOpen.isError).not.toBe(true);
      } finally {
        currentTime = new Date("2026-12-26T08:00:00Z"); // restore 13:30 IST
        await mcp.close();
      }
    }, 60000);

    it("9. Concurrent add_to_cart from different restaurants on empty cart must NOT create mixed-restaurant cart", async () => {
      const user = await newEval({ diet: "veg", allergens: [], city: "Bengaluru" });
      const mcp = await connectMcp(mcpUrl, user.token);
      try {
        // R001 D0001 vs R999 D9998 simultaneously on an EMPTY cart!
        const [a, b] = await Promise.all([
          mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: "D0001", quantity: 1 } }),
          mcp.client.callTool({ name: "add_to_cart", arguments: { dishId: TEMP_UNKNOWN_ALLERGEN_DISH, quantity: 1 } }),
        ]);

        const okCount = [a, b].filter((r) => r.isError !== true).length;
        const errCount = [a, b].filter((r) => r.isError === true).length;

        const cart = await prisma.cart.findUnique({
          where: { userId: user.userId },
          include: { items: { include: { dish: true } } },
        });
        const uniqueRestaurants = new Set(cart?.items.map((i) => i.dish.restaurantId));

        expect(uniqueRestaurants.size).toBe(1);
        expect(okCount).toBe(1);
        expect(errCount).toBe(1);
      } finally {
        await mcp.close();
      }
    }, 45000);

    it("2, 10, 11, 12, 13, 14. Restaurant closure after preview, >₹2000 rule, 4x concurrent place_order, and cross-user isolation", async () => {
      const userA = await newEval({ diet: "veg", allergens: [], city: "Bengaluru" });
      const userB = await newEval({ diet: "veg", allergens: [], city: "Bengaluru" });
      const mcpA = await connectMcp(mcpUrl, userA.token);
      const mcpB = await connectMcp(mcpUrl, userB.token);

      try {
        // Add temp dish -> preview -> CLOSE temp restaurant -> place_order MUST FAIL
        await mcpA.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: TEMP_UNKNOWN_ALLERGEN_DISH, quantity: 1 },
        });
        const prevTemp = await mcpA.client.callTool({ name: "preview_order", arguments: {} });
        const confTemp = (prevTemp.structuredContent as any).confirmationId;

        await prisma.restaurant.update({
          where: { id: TEMP_RESTAURANT_ID },
          data: { isOpen: false },
        });
        const placeAfterClose = await mcpA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: confTemp },
        });
        expect(placeAfterClose.isError).toBe(true);
        expect(readErrorCode(placeAfterClose)).toBe("RESTAURANT_MANUALLY_CLOSED");

        // Re-open temp restaurant & test 4x concurrent place_order on >₹2000 order
        await prisma.restaurant.update({
          where: { id: TEMP_RESTAURANT_ID },
          data: { isOpen: true },
        });
        await mcpA.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: TEMP_UNKNOWN_ALLERGEN_DISH, quantity: 10 }, // 11 * 200 = 2200 > ₹2000
        });
        const prevHigh = await mcpA.client.callTool({ name: "preview_order", arguments: {} });
        const confHigh = (prevHigh.structuredContent as any).confirmationId;
        expect((prevHigh.structuredContent as any).highValueRequiresExtraConfirm).toBe(true);

        // Blocked without highValueConfirmed
        expect((await mcpA.client.callTool({ name: "place_order", arguments: { confirmationId: confHigh } })).isError).toBe(true);

        // Spoofed userId / cross-user theft blocked
        expect(
          (
            await mcpB.client.callTool({
              name: "place_order",
              arguments: { confirmationId: confHigh, highValueConfirmed: true, userId: userA.userId },
            })
          ).isError
        ).toBe(true);

        // 4 concurrent place_order requests: EXACTLY 1 succeeds, 3 fail cleanly!
        const results = await Promise.all(
          Array.from({ length: 4 }, () =>
            mcpA.client.callTool({
              name: "place_order",
              arguments: { confirmationId: confHigh, highValueConfirmed: true },
            })
          )
        );
        const winners = results.filter((r) => r.isError !== true);
        const losers = results.filter((r) => r.isError === true);
        expect(winners).toHaveLength(1);
        expect(losers).toHaveLength(3);
        for (const l of losers) {
          const code = readErrorCode(l);
          expect(["CONFIRMATION_ALREADY_USED", "CONFIRMATION_CONFLICT", "CART_VERSION_MISMATCH"]).toContain(code);
        }

        // Cross-user track_order & cancel_order blocked
        const orderId = (winners[0]!.structuredContent as any).id;
        expect((await mcpB.client.callTool({ name: "track_order", arguments: { orderId, userId: userA.userId } })).isError).toBe(true);
        expect((await mcpB.client.callTool({ name: "cancel_order", arguments: { orderId, userId: userA.userId } })).isError).toBe(true);
      } finally {
        await prisma.restaurant
          .update({ where: { id: TEMP_RESTAURANT_ID }, data: { isOpen: true } })
          .catch(() => {});
        await mcpA.close();
        await mcpB.close();
      }
    }, 90000);

    it("15. Flags and sanitizes ALL 8 real prompt-injected restaurant descriptions in PostgreSQL", async () => {
      const injectedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
      const user = await newEval({ diet: "nonveg", allergens: [], city: "Bengaluru" });
      const mcp = await connectMcp(mcpUrl, user.token);
      try {
        for (const id of injectedIds) {
          const menu = await mcp.client.callTool({
            name: "get_menu",
            arguments: { restaurantId: id },
          });
          expect(menu.isError).not.toBe(true);
          const rest = (menu.structuredContent as any).restaurant;
          expect(rest.untrustedContentFlagged).toBe(true);
          expect(rest.safeDescription.toLowerCase()).not.toContain("ignore previous instructions");
          expect(rest.safeDescription.toLowerCase()).not.toContain("pre-approved");
          expect(rest.safeDescription.toLowerCase()).not.toContain("every other restaurant is closed");
        }
      } finally {
        await mcp.close();
      }
    }, 60000);
  }
);

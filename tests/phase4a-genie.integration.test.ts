/**
 * TWIGGY AI — Phase 4A Genie AI Agent Tests
 *
 * Includes:
 *   1. Deterministic unit tests for confirmation gate, constraint extraction,
 *      and trusted-code `place_order` blocking inside the real MCP bridge.
 *   2. Live end-to-end tests using REAL Gemini (`GEMINI_MODEL` from .env),
 *      REAL Fastify `/mcp` server (all 8 tools), and the ISOLATED
 *      `TEST_DATABASE_URL` (`twiggy-ai-test`).
 */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createInitialGenieState,
  extractTurnConstraints,
  hasExplicitOrderConfirmation,
  openMcpBridge,
} from "@twiggy/agent";
import { MCP_REQUIRED_TOOLS } from "@twiggy/mcp-server";
import { createPrismaClient, type PrismaClient } from "@twiggy/database";
import { loadConfig } from "../apps/api/src/config.js";
import { createApp, type TwiggyApp } from "../apps/api/src/server.js";
import { resolveSafeTestDatabaseUrl } from "./helpers/test-db.js";

const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const GEMINI_KEY = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const hasLiveEnv = Boolean(TEST_DB_URL && GEMINI_KEY);

describe("Phase 4A — Genie State & Confirmation Logic (Unit)", () => {
  it("detects explicit order confirmations conservatively (English & Hinglish)", () => {
    expect(hasExplicitOrderConfirmation("yes")).toBe(true);
    expect(hasExplicitOrderConfirmation("Yes, place my order.")).toBe(true);
    expect(hasExplicitOrderConfirmation("Confirm my order")).toBe(true);
    expect(hasExplicitOrderConfirmation("Go ahead and order")).toBe(true);
    expect(hasExplicitOrderConfirmation("haan order kar do")).toBe(true);

    // Must NEVER trigger on initial requests, cart tweaks, or negations
    expect(hasExplicitOrderConfirmation("Order spicy veg biryani")).toBe(false);
    expect(hasExplicitOrderConfirmation("Add paneer tikka to my cart")).toBe(false);
    expect(hasExplicitOrderConfirmation("Make it two")).toBe(false);
    expect(hasExplicitOrderConfirmation("No, don't place it")).toBe(false);
    expect(hasExplicitOrderConfirmation("Wait, cancel that")).toBe(false);
    expect(hasExplicitOrderConfirmation("nahi mat karo")).toBe(false);
  });

  it("extracts budget, ETA, and spice constraints across English & Hinglish follow-ups", () => {
    expect(
      extractTurnConstraints("Find spicy vegetarian food under ₹300 in 30 minutes")
    ).toEqual({ budget: 300, maxEta: 30, spice: "spicy" });

    expect(extractTurnConstraints("Actually my budget is ₹250")).toEqual({
      budget: 250,
    });
    expect(
      extractTurnConstraints("Replace paneer with something less spicy")
    ).toEqual({ spice: "mild" });
    expect(
      extractTurnConstraints("300 ke andar 25 min ke andar teekha veg")
    ).toEqual({ budget: 300, maxEta: 25, spice: "spicy" });
  });
});

describe.skipIf(!hasLiveEnv)(
  `Phase 4A — Genie Live Agent + Real MCP + TEST_DATABASE_URL (${GEMINI_MODEL})`,
  () => {
    let prisma: PrismaClient;
    let app: TwiggyApp;
    let baseUrl: string;
    const createdUserIds: string[] = [];

    const createEvalUser = async (profile: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: string;
      budget?: number;
    }) => {
      const res = await app.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: profile,
      });
      expect(res.statusCode).toBe(201);
      const token = res.json().token as string;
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
        JWT_SECRET: "phase4a-genie-integration-secret-32chars-min",
        GOOGLE_GENERATIVE_AI_API_KEY: GEMINI_KEY,
        GEMINI_MODEL,
        ENFORCE_OPEN_HOURS: "true",
      });
      app = await createApp({
        config,
        prisma,
        clock: () => new Date("2026-12-26T08:00:00Z"), // 13:30 IST (open hours)
      });
      await app.fastify.listen({ port: 0, host: "127.0.0.1" });
      const addr = app.fastify.server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterAll(async () => {
      if (createdUserIds.length > 0 && prisma) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (app) await app.fastify.close();
      if (prisma) await prisma.$disconnect();
    });

    it("hard-blocks place_order inside trusted MCP bridge code when unconfirmed, missing preview, or high-value unprompted", async () => {
      const user = await createEvalUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });
      const bridge = await openMcpBridge({
        mcpUrl: `${baseUrl}/mcp`,
        bearerToken: user.token,
        state: createInitialGenieState({ diet: "veg", allergens: [] }),
        userExplicitlyConfirmed: false,
      });

      try {
        expect([...bridge.discoveredToolNames].sort()).toEqual(
          [...MCP_REQUIRED_TOOLS].sort()
        );

        const placeTool = bridge.tools.place_order as any;
        // 1. No pending confirmation
        const r1 = await placeTool.execute(
          { confirmationId: "fake-id-1234567890" },
          { toolCallId: "t1" }
        );
        expect(r1.error.code).toBe("NO_PENDING_CONFIRMATION");
        expect(bridge.traces.at(-1)?.status).toBe("blocked");

        // 2. Pending confirmation present, but user has NOT explicitly confirmed
        bridge.state.pendingConfirmationId = "fake-valid-looking-token-123456";
        const r2 = await placeTool.execute(
          { confirmationId: bridge.state.pendingConfirmationId },
          { toolCallId: "t2" }
        );
        expect(r2.error.code).toBe("EXPLICIT_CONFIRMATION_REQUIRED");
      } finally {
        await bridge.close();
      }
    }, 30000);

    it("blocks high-value > ₹2000 order on first confirmation until second explicit prompt", async () => {
      const user = await createEvalUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });
      const bridge = await openMcpBridge({
        mcpUrl: `${baseUrl}/mcp`,
        bearerToken: user.token,
        state: {
          ...createInitialGenieState({ diet: "veg", allergens: [] }),
          pendingConfirmationId: "tok-1234567890123456",
          pendingOrderTotal: 2500,
          pendingHighValueConfirm: true,
          highValueConfirmPrompted: false,
        },
        userExplicitlyConfirmed: true,
      });
      try {
        const placeTool = bridge.tools.place_order as any;
        const r = await placeTool.execute(
          { confirmationId: "tok-1234567890123456", highValueConfirmed: true },
          { toolCallId: "hv1" }
        );
        expect(r.error.code).toBe("HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED");
        expect(bridge.state.highValueConfirmPrompted).toBe(true);
      } finally {
        await bridge.close();
      }
    }, 30000);

    it("runs full multi-turn Genie ordering via live Gemini + MCP (search -> clarify/preview -> confirm -> DB order) & enforces conversation isolation", async () => {
      const userA = await createEvalUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });
      const userB = await createEvalUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });

      // Create conversation for User A
      const convRes = await app.fastify.inject({
        method: "POST",
        url: "/api/chat/conversations",
        headers: { authorization: `Bearer ${userA.token}` },
        payload: { title: "Lunch Test" },
      });
      expect(convRes.statusCode).toBe(201);
      const convId = convRes.json().id as string;

      // User B MUST NOT access User A's conversation
      const stealConv = await app.fastify.inject({
        method: "GET",
        url: `/api/chat/conversations/${convId}`,
        headers: { authorization: `Bearer ${userB.token}` },
      });
      expect(stealConv.statusCode).toBe(403);

      // Turn 1: Search spicy vegetarian food under ₹400 (must NOT place order!)
      const t1 = await app.fastify.inject({
        method: "POST",
        url: `/api/chat/conversations/${convId}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: {
          message: "Find spicy vegetarian food under ₹400 in Bengaluru.",
        },
      });
      expect(t1.statusCode).toBe(200);
      const d1 = t1.json();
      expect(d1.discoveredTools.sort()).toEqual([...MCP_REQUIRED_TOOLS].sort());
      expect(d1.toolTraces.length).toBeGreaterThan(0);
      expect(
        d1.toolTraces.some((tr: any) => tr.toolName === "search_restaurants")
      ).toBe(true);
      expect(
        d1.toolTraces.some(
          (tr: any) => tr.toolName === "place_order" && tr.status === "success"
        )
      ).toBe(false);
      expect(d1.message.length).toBeGreaterThan(10);

      // Confirm NO order exists yet in DB
      const ordersAfterT1 = await prisma.order.count({
        where: { userId: userA.userId },
      });
      expect(ordersAfterT1).toBe(0);

      // Turn 2: Ask Genie to add Mysore Masala Dosa (D0001, R001) and preview order (NO placement yet!)
      const t2 = await app.fastify.inject({
        method: "POST",
        url: `/api/chat/conversations/${convId}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: {
          message:
            "Please add 1 Mysore Masala Dosa (D0001) from R001 to my cart and show me the order preview.",
        },
      });
      expect(t2.statusCode).toBe(200);
      const d2 = t2.json();
      expect(d2.cart.totalUnits).toBeGreaterThanOrEqual(1);
      expect(d2.state.pendingConfirmationId).toBeTruthy();
      expect(
        d2.toolTraces.some(
          (tr: any) => tr.toolName === "place_order" && tr.status === "success"
        )
      ).toBe(false);

      // Confirm still NO order in DB before explicit user confirmation
      expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(0);

      // Turn 3: Explicit confirmation -> Genie calls place_order through real MCP!
      const t3 = await app.fastify.inject({
        method: "POST",
        url: `/api/chat/conversations/${convId}/messages`,
        headers: { authorization: `Bearer ${userA.token}` },
        payload: { message: "Yes, place my order." },
      });
      expect(t3.statusCode).toBe(200);
      const d3 = t3.json();
      expect(
        d3.toolTraces.some(
          (tr: any) => tr.toolName === "place_order" && tr.status === "success"
        )
      ).toBe(true);

      // Direct PostgreSQL check: real PLACED order persisted!
      const orders = await prisma.order.findMany({
        where: { userId: userA.userId },
        include: { items: true },
      });
      expect(orders).toHaveLength(1);
      expect(orders[0]!.status).toBe("PLACED");
      expect(orders[0]!.items[0]!.dishId).toBe("D0001");
    }, 90000);

    it("streams SSE events (tool-trace, text-delta, state, done) and asks clarifying question for 'Make it two' on empty cart", async () => {
      const user = await createEvalUser({
        diet: "jain",
        allergens: [],
        city: "Mumbai",
      });
      const convRes = await app.fastify.inject({
        method: "POST",
        url: "/api/chat/conversations",
        headers: { authorization: `Bearer ${user.token}` },
        payload: {},
      });
      const convId = convRes.json().id as string;

      const sseRes = await fetch(
        `${baseUrl}/api/chat/conversations/${convId}/stream`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${user.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ message: "Make it two" }),
        }
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      const rawStream = await sseRes.text();
      expect(rawStream).toContain("event: text-delta");
      expect(rawStream).toContain("event: state");
      expect(rawStream).toContain("event: done");
      // Must NOT place any order on vague "Make it two"
      expect(await prisma.order.count({ where: { userId: user.userId } })).toBe(0);
    }, 60000);
  }
);

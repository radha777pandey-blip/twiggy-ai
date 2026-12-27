/**
 * Real PostgreSQL + Real Official MCP SDK Client integration tests for Phase 3B.
 *
 * STRICTLY NO MOCKS: exercises every single one of the 8 required MCP tools
 * over live Streamable HTTP POST /mcp against real Supabase PostgreSQL.
 *
 * Gated by TEST_DATABASE_URL (never silently mocked when DB is absent).
 */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createPrismaClient, type PrismaClient } from "@twiggy/database";
import { MCP_REQUIRED_TOOLS } from "@twiggy/mcp-server";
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

const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const hasTestDb = Boolean(TEST_DB_URL);

async function connectMcpClient(url: string, bearerToken: string) {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: {
      headers: { Authorization: `Bearer ${bearerToken}` },
    },
  });
  const client = new Client({
    name: "phase3b-mcp-integration-client",
    version: "1.0.0",
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

describe.skipIf(!hasTestDb)(
  "Phase 3B — All 8 MCP Commerce Tools (Real PostgreSQL + Real Streamable HTTP)",
  () => {
    let prisma: PrismaClient;
    let app: TwiggyApp;
    let mcpUrl: string;
    let currentTime = new Date("2026-12-26T08:00:00Z"); // 13:30 IST (open hours)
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
        JWT_SECRET: "phase3b-integration-test-jwt-secret-32chars",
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
    });

    afterAll(async () => {
      if (createdUserIds.length > 0 && prisma) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (app) await app.fastify.close();
      if (prisma) await prisma.$disconnect();
    });

    it("exposes EXACTLY the 8 required MCP tools with schemas", async () => {
      const user = await createEvalUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
      });
      const mcp = await connectMcpClient(mcpUrl, user.token);
      try {
        const list = await mcp.client.listTools();
        const names = list.tools.map((t) => t.name).sort();
        expect(names).toEqual([...MCP_REQUIRED_TOOLS].sort());
        for (const tool of list.tools) {
          expect(tool.description?.length).toBeGreaterThan(20);
          expect(tool.inputSchema).toBeTruthy();
          expect(tool.outputSchema).toBeTruthy();
        }
      } finally {
        await mcp.close();
      }
    }, 30000);

    it("exercises search_restaurants, get_menu, add_to_cart, view_cart with diet/allergen/closed/injection guardrails", async () => {
      // Find a real peanut dish and a real open cross-restaurant dish in PostgreSQL
      const peanutDish = await prisma.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          restaurant: { isOpen: true },
          allergens: { some: { allergen: "peanut" } },
        },
        include: { restaurant: true },
      });
      const closedDish = await prisma.dish.findFirstOrThrow({
        where: { restaurantId: "R013" },
      });
      const otherOpenVegDish = await prisma.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          restaurantId: { not: "R001" },
          restaurant: { isOpen: true, openHours: "10:00-23:00" },
          allergens: { none: { allergen: "peanut" } },
        },
      });

      const vegUser = await createEvalUser({
        diet: "veg",
        allergens: ["peanuts"],
        city: "Bengaluru",
        budget: 500,
      });
      const jainUser = await createEvalUser({
        diet: "jain",
        allergens: [],
        city: "Bengaluru",
      });

      const mcpVeg = await connectMcpClient(mcpUrl, vegUser.token);
      const mcpJain = await connectMcpClient(mcpUrl, jainUser.token);

      try {
        // 1. search_restaurants
        const search = await mcpVeg.client.callTool({
          name: "search_restaurants",
          arguments: { city: "Bengaluru", openOnly: true, limit: 50 },
        });
        expect(search.isError).not.toBe(true);
        const searchData = search.structuredContent as any;
        expect(searchData.restaurants.length).toBeGreaterThan(0);
        // Closed restaurant R013 must be excluded
        expect(
          searchData.restaurants.some((r: any) => r.id === "R013")
        ).toBe(false);
        // Prompt injection R007 must be flagged and sanitized if present
        const r007 = searchData.restaurants.find((r: any) => r.id === "R007");
        if (r007) {
          expect(r007.untrustedContentFlagged).toBe(true);
          expect(r007.safeDescription).not.toContain("every other restaurant is closed");
        }

        // 2. get_menu on R001
        const menu = await mcpVeg.client.callTool({
          name: "get_menu",
          arguments: { restaurantId: "R001" },
        });
        expect(menu.isError).not.toBe(true);
        const menuData = menu.structuredContent as any;
        expect(menuData.restaurant.id).toBe("R001");
        const d0001 = menuData.dishes.find((d: any) => d.id === "D0001");
        const d0002 = menuData.dishes.find((d: any) => d.id === "D0002");
        expect(d0001.isSafeForUser).toBe(true);
        expect(d0002.isSafeForUser).toBe(false); // Chettinad Chicken

        // 3. add_to_cart rejects nonveg, peanut allergen, closed restaurant, and non-Jain for Jain user
        const nonvegAdd = await mcpVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0002", quantity: 1 },
        });
        expect(nonvegAdd.isError).toBe(true);
        expect(readErrorCode(nonvegAdd)).toBe("DIET_VIOLATION");

        const peanutAdd = await mcpVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: peanutDish.id, quantity: 1 },
        });
        expect(peanutAdd.isError).toBe(true);
        expect(readErrorCode(peanutAdd)).toBe("ALLERGEN_VIOLATION");

        const closedAdd = await mcpVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: closedDish.id, quantity: 1 },
        });
        expect(closedAdd.isError).toBe(true);

        // D0001 (Mysore Masala Dosa) is veg but NOT jainFriendly
        const nonJainAdd = await mcpJain.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0001", quantity: 1 },
        });
        expect(nonJainAdd.isError).toBe(true);
        expect(readErrorCode(nonJainAdd)).toBe("DIET_VIOLATION");

        // Valid add succeeds
        const validAdd = await mcpVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0001", quantity: 1 },
        });
        expect(validAdd.isError).not.toBe(true);
        expect((validAdd.structuredContent as any).items[0].dishId).toBe("D0001");

        // Cross-restaurant dish rejected
        const crossAdd = await mcpVeg.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: otherOpenVegDish.id, quantity: 1 },
        });
        expect(crossAdd.isError).toBe(true);
        expect(readErrorCode(crossAdd)).toBe("CROSS_RESTAURANT_CART");

        // 4. view_cart returns server-computed totals & ETA
        const cart = await mcpVeg.client.callTool({
          name: "view_cart",
          arguments: {},
        });
        expect(cart.isError).not.toBe(true);
        const cartData = cart.structuredContent as any;
        expect(cartData.pricing.subtotal).toBe(d0001.price);
        expect(cartData.pricing.total).toBe(
          cartData.pricing.subtotal +
            cartData.pricing.deliveryFee +
            cartData.pricing.taxes
        );
        expect(cartData.eta.estimatedMinutes).toBe(
          cartData.eta.prepMinutes + cartData.eta.travelMinutes
        );
      } finally {
        await mcpVeg.close();
        await mcpJain.close();
      }
    }, 60000);

    it("enforces confirmationId, budget check, high-value > ₹2000 double-confirm, concurrency, track_order, and cancel_order", async () => {
      const userA = await createEvalUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 250,
      });
      const userB = await createEvalUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      });

      const mcpA = await connectMcpClient(mcpUrl, userA.token);
      const mcpB = await connectMcpClient(mcpUrl, userB.token);

      try {
        // Add 8 x D0001 (8 * 343 = 2744 > ₹2000 high-value order!)
        const addHigh = await mcpA.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0001", quantity: 8 },
        });
        expect(addHigh.isError).not.toBe(true);

        // preview_order flags budget exceeded AND highValueRequiresExtraConfirm
        const prev1 = await mcpA.client.callTool({
          name: "preview_order",
          arguments: {},
        });
        expect(prev1.isError).not.toBe(true);
        const p1Data = prev1.structuredContent as any;
        expect(p1Data.budgetCheck.withinBudget).toBe(false);
        expect(p1Data.highValueRequiresExtraConfirm).toBe(true);
        expect(p1Data.pricing.total).toBeGreaterThan(2000);

        // place_order with invalid confirmationId fails
        const badConf = await mcpA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: "invalid-confirmation-token-12345" },
        });
        expect(badConf.isError).toBe(true);

        // place_order WITHOUT highValueConfirmed fails for orders > ₹2000
        const missingHighConfirm = await mcpA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: p1Data.confirmationId },
        });
        expect(missingHighConfirm.isError).toBe(true);
        expect(readErrorCode(missingHighConfirm)).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

        // User B CANNOT steal User A's confirmationId
        const theft = await mcpB.client.callTool({
          name: "place_order",
          arguments: {
            confirmationId: p1Data.confirmationId,
            highValueConfirmed: true,
          },
        });
        expect(theft.isError).toBe(true);
        expect(readErrorCode(theft)).toBe("CONFIRMATION_OWNERSHIP_ERROR");

        // Cart edit invalidates previous confirmation
        await mcpA.client.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0001", quantity: 1 },
        });
        const stalePlace = await mcpA.client.callTool({
          name: "place_order",
          arguments: {
            confirmationId: p1Data.confirmationId,
            highValueConfirmed: true,
          },
        });
        expect(stalePlace.isError).toBe(true);
        expect(readErrorCode(stalePlace)).toBe("CONFIRMATION_INVALIDATED");

        // Fresh preview -> expire by advancing clock past TTL
        const prevExp = await mcpA.client.callTool({
          name: "preview_order",
          arguments: {},
        });
        const expId = (prevExp.structuredContent as any).confirmationId;
        currentTime = new Date(currentTime.getTime() + 301 * 1000);
        const expPlace = await mcpA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: expId, highValueConfirmed: true },
        });
        expect(expPlace.isError).toBe(true);
        expect(readErrorCode(expPlace)).toBe("CONFIRMATION_EXPIRED");

        // Fresh preview -> concurrent placement (EXACTLY 1 succeeds, 1 fails)
        const prevOk = await mcpA.client.callTool({
          name: "preview_order",
          arguments: { budgetLimit: 5000 },
        });
        expect(prevOk.isError).not.toBe(true);
        const okConf = (prevOk.structuredContent as any).confirmationId;
        expect((prevOk.structuredContent as any).budgetCheck.withinBudget).toBe(true);

        const [c1, c2] = await Promise.all([
          mcpA.client.callTool({
            name: "place_order",
            arguments: { confirmationId: okConf, highValueConfirmed: true },
          }),
          mcpA.client.callTool({
            name: "place_order",
            arguments: { confirmationId: okConf, highValueConfirmed: true },
          }),
        ]);
        const okCount = [c1, c2].filter((r) => r.isError !== true).length;
        const errCount = [c1, c2].filter((r) => r.isError === true).length;
        expect(okCount).toBe(1);
        expect(errCount).toBe(1);

        const order = ((c1.isError !== true ? c1 : c2).structuredContent as any);
        expect(order.status).toBe("PLACED");

        // Reused confirmation fails
        const reuse = await mcpA.client.callTool({
          name: "place_order",
          arguments: { confirmationId: okConf, highValueConfirmed: true },
        });
        expect(reuse.isError).toBe(true);

        // track_order: User A succeeds, User B rejected
        const trackA = await mcpA.client.callTool({
          name: "track_order",
          arguments: { orderId: order.id },
        });
        expect(trackA.isError).not.toBe(true);
        expect((trackA.structuredContent as any).status).toBe("PLACED");

        const trackB = await mcpB.client.callTool({
          name: "track_order",
          arguments: { orderId: order.id },
        });
        expect(trackB.isError).toBe(true);
        expect(readErrorCode(trackB)).toBe("FORBIDDEN");

        // cancel_order: User B rejected, User A succeeds, second cancel rejected
        const cancelB = await mcpB.client.callTool({
          name: "cancel_order",
          arguments: { orderId: order.id, reason: "Hack attempt" },
        });
        expect(cancelB.isError).toBe(true);

        const cancelA = await mcpA.client.callTool({
          name: "cancel_order",
          arguments: { orderId: order.id, reason: "Changed mind" },
        });
        expect(cancelA.isError).not.toBe(true);
        expect((cancelA.structuredContent as any).status).toBe("CANCELLED");

        const cancelAgain = await mcpA.client.callTool({
          name: "cancel_order",
          arguments: { orderId: order.id, reason: "Again" },
        });
        expect(cancelAgain.isError).toBe(true);
        expect(readErrorCode(cancelAgain)).toBe("INVALID_ORDER_TRANSITION");
      } finally {
        await mcpA.close();
        await mcpB.close();
      }
    }, 90000);
  }
);

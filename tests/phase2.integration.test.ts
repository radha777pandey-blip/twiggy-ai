/**
 * Real PostgreSQL integration test suite for Phase 2 backend.
 *
 * STRICTLY NO MOCKS: This suite runs ONLY against a real PostgreSQL test database
 * specified by TEST_DATABASE_URL (never DATABASE_URL unless explicitly matching a test DB).
 *
 * Run once TEST_DATABASE_URL is migrated and seeded:
 *   TEST_DATABASE_URL="postgresql://..." npx vitest run tests/phase2.integration.test.ts
 */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, type PrismaClient } from "@twiggy/database";
import { loadConfig } from "../apps/api/src/config.js";
import { createApp, type TwiggyApp } from "../apps/api/src/server.js";
import { resolveSafeTestDatabaseUrl } from "./helpers/test-db.js";

const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const hasTestDb = Boolean(TEST_DB_URL);

describe.skipIf(!hasTestDb)(
  "Phase 2 Integration Tests (Real PostgreSQL)",
  () => {
    let prisma: PrismaClient;
    let twiggy: TwiggyApp;
    let currentTime = new Date("2026-12-26T08:00:00Z"); // 13:30 IST (open hours)

    beforeAll(async () => {
      prisma = createPrismaClient(TEST_DB_URL!);
      const config = loadConfig({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        DATABASE_URL: TEST_DB_URL!,
        JWT_SECRET: "integration-test-jwt-secret-at-least-32-chars",
        ORDER_CONFIRMATION_TTL_SECONDS: "300",
        ENFORCE_OPEN_HOURS: "true",
      });
      twiggy = await createApp({
        config,
        prisma,
        clock: () => currentTime,
      });
      await twiggy.fastify.ready();
    });

    afterAll(async () => {
      if (twiggy) await twiggy.fastify.close();
      if (prisma) await prisma.$disconnect();
    });

    it("supports signup, login, profile update, and rejects duplicate emails", async () => {
      const email = `user-${Date.now()}@twiggy-test.local`;
      const signup = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: {
          name: "Test Diner",
          email,
          password: "StrongPassword!123",
          diet: "veg",
          allergens: ["peanuts"],
          city: "Bangalore",
          defaultBudget: 500,
        },
      });
      expect(signup.statusCode).toBe(201);
      const { token, user } = signup.json();
      expect(token).toBeTruthy();
      expect(user.city).toBe("Bengaluru");
      expect(user.allergens).toEqual(["peanut"]);

      const dup = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: {
          name: "Dup",
          email,
          password: "StrongPassword!123",
        },
      });
      expect(dup.statusCode).toBe(409);

      const login = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email, password: "StrongPassword!123" },
      });
      expect(login.statusCode).toBe(200);
      expect(login.json().token).toBeTruthy();

      const patch = await twiggy.fastify.inject({
        method: "PATCH",
        url: "/api/profile",
        headers: { authorization: `Bearer ${token}` },
        payload: { defaultBudget: 350 },
      });
      expect(patch.statusCode).toBe(200);
      expect(patch.json().defaultBudget).toBe(350);
    }, 30000);

    it("creates isolated eval users via /api/eval/token and enforces diet/allergen/closed rules", async () => {
      const evalA = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: {
          diet: "veg",
          allergens: ["peanuts"],
          city: "Bengaluru",
          budget: 500,
        },
      });
      expect(evalA.statusCode).toBe(201);
      const tokenA = evalA.json().token;

      const evalB = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: { diet: "jain", allergens: [], city: "Bengaluru" },
      });
      expect(evalB.statusCode).toBe(201);
      const tokenB = evalB.json().token;

      // Veg user rejected from nonveg dish D0002 (Chettinad Chicken at R001)
      const nonvegAttempt = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { dishId: "D0002", quantity: 1 },
      });
      expect(nonvegAttempt.statusCode).toBe(422);
      expect(nonvegAttempt.json().error.code).toBe("DIET_VIOLATION");

      // Closed restaurant R013 must reject cart add
      const closedMenu = await twiggy.fastify.inject({
        method: "GET",
        url: "/api/restaurants/R013/menu",
      });
      const closedDishId = closedMenu.json().dishes[0].id;
      const closedAttempt = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { dishId: closedDishId, quantity: 1 },
      });
      expect(closedAttempt.statusCode).toBe(422);

      // Valid veg dish D0001 succeeds for User A
      const addOk = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { dishId: "D0001", quantity: 1 },
      });
      expect(addOk.statusCode).toBe(201);
      expect(addOk.json().version).toBe(2);

      // User A previews order -> gets confirmation ID
      const preview = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders/preview",
        headers: { authorization: `Bearer ${tokenA}` },
        payload: {},
      });
      expect(preview.statusCode).toBe(200);
      const confirmationId = preview.json().confirmationId;
      expect(confirmationId).toBeTruthy();

      // User B CANNOT steal User A's confirmation ID
      const steal = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders",
        headers: { authorization: `Bearer ${tokenB}` },
        payload: { confirmationId },
      });
      expect(steal.statusCode).toBe(403);

      // Concurrent placement: only ONE request may succeed!
      const [r1, r2] = await Promise.all([
        twiggy.fastify.inject({
          method: "POST",
          url: "/api/orders",
          headers: { authorization: `Bearer ${tokenA}` },
          payload: { confirmationId },
        }),
        twiggy.fastify.inject({
          method: "POST",
          url: "/api/orders",
          headers: { authorization: `Bearer ${tokenA}` },
          payload: { confirmationId },
        }),
      ]);
      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const winner = r1.statusCode === 201 ? r1.json() : r2.json();
      expect(winner.status).toBe("PLACED");

      // Reused confirmation fails
      const reuse = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders",
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { confirmationId },
      });
      expect(reuse.statusCode).toBe(409);

      // Advance order deterministically through full lifecycle
      for (const expected of [
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]) {
        const adv = await twiggy.fastify.inject({
          method: "POST",
          url: `/api/orders/${winner.id}/advance`,
          headers: { authorization: `Bearer ${tokenA}` },
        });
        expect(adv.statusCode).toBe(200);
        expect(adv.json().order.status).toBe(expected);
      }

      // Cannot cancel DELIVERED order
      const cancelAfterDelivered = await twiggy.fastify.inject({
        method: "POST",
        url: `/api/orders/${winner.id}/cancel`,
        headers: { authorization: `Bearer ${tokenA}` },
        payload: { reason: "Too late" },
      });
      expect(cancelAfterDelivered.statusCode).toBe(409);
    }, 45000);

    it("invalidates confirmation on cart edit and rejects expired confirmations", async () => {
      const ev = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: { diet: "veg", allergens: [], city: "Bengaluru" },
      });
      const token = ev.json().token;

      await twiggy.fastify.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: { authorization: `Bearer ${token}` },
        payload: { dishId: "D0001", quantity: 1 },
      });

      const p1 = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders/preview",
        headers: { authorization: `Bearer ${token}` },
      });
      const conf1 = p1.json().confirmationId;

      // Modify cart -> invalidates conf1
      await twiggy.fastify.inject({
        method: "POST",
        url: "/api/cart/items",
        headers: { authorization: `Bearer ${token}` },
        payload: { dishId: "D0001", quantity: 1 },
      });

      const staleAttempt = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders",
        headers: { authorization: `Bearer ${token}` },
        payload: { confirmationId: conf1 },
      });
      expect(staleAttempt.statusCode).toBe(409);

      // Fresh preview then advance clock past TTL (301s)
      const p2 = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders/preview",
        headers: { authorization: `Bearer ${token}` },
      });
      const conf2 = p2.json().confirmationId;
      currentTime = new Date(currentTime.getTime() + 301 * 1000);

      const expiredAttempt = await twiggy.fastify.inject({
        method: "POST",
        url: "/api/orders",
        headers: { authorization: `Bearer ${token}` },
        payload: { confirmationId: conf2 },
      });
      expect(expiredAttempt.statusCode).toBe(422);
      expect(expiredAttempt.json().error.code).toBe("CONFIRMATION_EXPIRED");
    }, 30000);
  }
);

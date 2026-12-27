/**
 * TWIGGY AI — Phase 6 SSE Live Order Tracking Integration Tests
 *
 * Uses REAL Fastify server, REAL OrderSimulator events, and the ISOLATED
 * `TEST_DATABASE_URL` (`twiggy-ai-test`).
 */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, type PrismaClient } from "@twiggy/database";
import { loadConfig } from "../apps/api/src/config.js";
import { createApp, type TwiggyApp } from "../apps/api/src/server.js";
import { resolveSafeTestDatabaseUrl } from "./helpers/test-db.js";

const TEST_DB_URL = resolveSafeTestDatabaseUrl();
const hasTestDb = Boolean(TEST_DB_URL);

function parseSseFrames(chunk: string): Array<{ event: string; data: any }> {
  const out: Array<{ event: string; data: any }> = [];
  for (const frame of chunk.split("\n\n")) {
    if (!frame.trim() || frame.startsWith(":")) continue;
    let event = "";
    let data = "";
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (event && data) {
      out.push({ event, data: JSON.parse(data) });
    }
  }
  return out;
}

describe.skipIf(!hasTestDb)(
  "Phase 6 — Authenticated SSE Live Order Tracking (TEST_DATABASE_URL)",
  () => {
    let prisma: PrismaClient;
    let app: TwiggyApp;
    let baseUrl: string;
    const createdUserIds: string[] = [];

    const createEval = async () => {
      const r = await app.fastify.inject({
        method: "POST",
        url: "/api/eval/token",
        payload: { diet: "veg", allergens: [], city: "Bengaluru" },
      });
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
        JWT_SECRET: "phase6-sse-order-tracking-secret-32chars-min",
        ENFORCE_OPEN_HOURS: "true",
      });
      app = await createApp({
        config,
        prisma,
        clock: () => new Date("2026-12-26T08:00:00Z"), // 13:30 IST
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

    it("enforces auth (401) & ownership (403), streams live simulator transitions, and cleans up listeners", async () => {
      const owner = await createEval();
      const intruder = await createEval();

      // Create real order for owner
      await app.services.cart.addItem(owner.userId, { dishId: "D0001", quantity: 1 });
      const preview = await app.services.orders.previewOrder(owner.userId);
      const order = await app.services.orders.placeOrder(owner.userId, {
        confirmationId: preview.confirmationId,
      });

      // Unauthenticated -> 401
      const noAuth = await fetch(`${baseUrl}/api/orders/${order.id}/stream`);
      expect(noAuth.status).toBe(401);

      // Cross-user intruder -> 403
      const forbidden = await fetch(`${baseUrl}/api/orders/${order.id}/stream`, {
        headers: { Authorization: `Bearer ${intruder.token}` },
      });
      expect(forbidden.status).toBe(403);

      // Connect owner SSE stream
      const controller = new AbortController();
      const sseRes = await fetch(`${baseUrl}/api/orders/${order.id}/stream`, {
        headers: {
          Authorization: `Bearer ${owner.token}`,
          Accept: "text/event-stream",
        },
        signal: controller.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      const received: Array<{ event: string; data: any }> = [];

      const readLoop = (async () => {
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const idx = buf.lastIndexOf("\n\n");
          if (idx >= 0) {
            received.push(...parseSseFrames(buf.slice(0, idx + 2)));
            buf = buf.slice(idx + 2);
          }
        }
      })();

      // Wait briefly for initial snapshot + listener registration
      await new Promise((r) => setTimeout(r, 150));
      expect(app.services.simulator.listenerCount("order:transition")).toBe(1);

      // Advance order through entire lifecycle -> stream must emit every transition & auto-close
      for (let i = 0; i < 4; i++) {
        const adv = await fetch(`${baseUrl}/api/orders/${order.id}/advance`, {
          method: "POST",
          headers: { Authorization: `Bearer ${owner.token}` },
        });
        expect(adv.status).toBe(200);
      }

      await readLoop;

      expect(received[0]?.event).toBe("snapshot");
      expect(received[0]?.data?.status).toBe("PLACED");

      const updateStatuses = received
        .filter((f) => f.event === "order-update")
        .map((f) => f.data.order.status);
      expect(updateStatuses).toEqual([
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]);

      // Verify zero leaked simulator listeners
      expect(app.services.simulator.listenerCount("order:transition")).toBe(0);

      // Verify Last-Event-ID missed-event recovery on reconnect against terminal order
      const replayRes = await fetch(`${baseUrl}/api/orders/${order.id}/stream`, {
        headers: {
          Authorization: `Bearer ${owner.token}`,
          Accept: "text/event-stream",
          "Last-Event-ID": "2020-01-01T00:00:00.000Z",
        },
      });
      expect(replayRes.status).toBe(200);
      const replayFrames = parseSseFrames(await replayRes.text());
      expect(replayFrames[0]?.event).toBe("snapshot");
      expect(replayFrames.filter((f) => f.event === "order-update").length).toBeGreaterThanOrEqual(4);
    }, 45000);
  }
);

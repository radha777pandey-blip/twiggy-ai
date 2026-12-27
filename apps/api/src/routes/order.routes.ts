import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  CancelOrderInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  type OrderService,
} from "../services/order.service.js";
import type {
  OrderSimulator,
  OrderTransitionEvent,
} from "../simulator/order-simulator.js";
import type { AppConfig } from "../config.js";

export function registerOrderRoutes(
  app: FastifyInstance,
  orderService: OrderService,
  orderSimulator: OrderSimulator,
  requireAuth: preHandlerHookHandler,
  config?: AppConfig
): void {
  app.post(
    "/api/orders/preview",
    { preHandler: requireAuth },
    async (request) => {
      const body = PreviewOrderInputSchema.parse(request.body ?? {});
      return orderService.previewOrder(request.authUser!.id, body);
    }
  );

  app.post(
    "/api/orders",
    { preHandler: requireAuth },
    async (request, reply) => {
      const body = PlaceOrderInputSchema.parse(request.body);
      const order = await orderService.placeOrder(request.authUser!.id, body);
      return reply.code(201).send(order);
    }
  );

  app.get("/api/orders", { preHandler: requireAuth }, async (request) => {
    const orders = await orderService.listOrders(request.authUser!.id);
    return { orders };
  });

  app.get<{ Params: { id: string } }>(
    "/api/orders/:id",
    { preHandler: requireAuth },
    async (request) => {
      return orderService.getOrder(request.authUser!.id, request.params.id);
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/orders/:id/cancel",
    { preHandler: requireAuth },
    async (request) => {
      const body = CancelOrderInputSchema.parse(request.body ?? {});
      return orderService.cancelOrder(
        request.authUser!.id,
        request.params.id,
        body
      );
    }
  );

  // Authenticated SSE live order status stream (strict ownership, reconnect-safe, clean teardown)
  app.get<{ Params: { id: string } }>(
    "/api/orders/:id/stream",
    { preHandler: requireAuth },
    async (request, reply) => {
      const userId = request.authUser!.id;
      const orderId = request.params.id;
      const lastEventIdHeader = request.headers["last-event-id"];
      const lastEventId =
        typeof lastEventIdHeader === "string" ? lastEventIdHeader.trim() : null;
      // Enforce ownership & load initial persisted state before hijacking response
      const initialOrder = await orderService.getOrder(userId, orderId);

      const reqOrigin = request.headers.origin;
      const allowOrigin =
        reqOrigin &&
        config &&
        (config.corsOrigins.includes("*") || config.corsOrigins.includes(reqOrigin))
          ? reqOrigin
          : undefined;

      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        ...(allowOrigin
          ? {
              "Access-Control-Allow-Origin": allowOrigin,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });

      const sendEvent = (event: string, data: unknown, id?: string) => {
        if (!reply.raw.writableEnded) {
          const idLine = id ? `id: ${id}\n` : "";
          reply.raw.write(`${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      // Send persisted initial snapshot immediately (source of truth across API restarts)
      const latestTs =
        initialOrder.statusHistory.at(-1)?.timestamp ?? initialOrder.updatedAt;
      sendEvent("snapshot", initialOrder, latestTs);

      // Missed-event recovery when client reconnects with Last-Event-ID timestamp
      if (lastEventId) {
        const lastMs = Date.parse(lastEventId);
        if (Number.isFinite(lastMs)) {
          const missed = initialOrder.statusHistory.filter(
            (h) => Date.parse(h.timestamp) > lastMs
          );
          for (const entry of missed) {
            sendEvent(
              "order-update",
              { event: entry, order: initialOrder },
              entry.timestamp
            );
          }
        }
      }

      // Terminal orders need no ongoing subscription
      if (
        initialOrder.status === "DELIVERED" ||
        initialOrder.status === "CANCELLED"
      ) {
        reply.raw.end();
        return;
      }

      let closed = false;
      const onTransition = async (ev: OrderTransitionEvent) => {
        if (closed || ev.orderId !== orderId || ev.userId !== userId) return;
        try {
          const fresh = await orderService.getOrder(userId, orderId);
          sendEvent("order-update", { event: ev, order: fresh }, ev.timestamp);
          if (fresh.status === "DELIVERED" || fresh.status === "CANCELLED") {
            cleanup();
            if (!reply.raw.writableEnded) reply.raw.end();
          }
        } catch {
          // Ignore transient read errors while client stays connected
        }
      };

      const heartbeat = setInterval(() => {
        if (!closed && !reply.raw.writableEnded) {
          reply.raw.write(": keepalive\n\n");
        }
      }, 25_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        orderSimulator.off("order:transition", onTransition);
      };

      orderSimulator.on("order:transition", onTransition);
      request.raw.once("close", cleanup);
      reply.raw.once("close", cleanup);
    }
  );

  // Deterministic simulator step endpoint (enforces ownership + valid state transitions)
  app.post<{ Params: { id: string } }>(
    "/api/orders/:id/advance",
    { preHandler: requireAuth },
    async (request) => {
      // Verify ownership first
      await orderService.getOrder(request.authUser!.id, request.params.id);
      const event = await orderSimulator.advanceOrder(
        request.params.id,
        `simulator:${request.authUser!.id}`
      );
      const updated = await orderService.getOrder(
        request.authUser!.id,
        request.params.id
      );
      return { event, order: updated };
    }
  );
}

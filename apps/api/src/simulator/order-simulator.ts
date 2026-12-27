import { EventEmitter } from "node:events";
import type { PrismaClient } from "@twiggy/database";
import { ALLOWED_ORDER_TRANSITIONS, type OrderStatus } from "@twiggy/shared";
import { ConflictError, NotFoundError } from "../errors.js";

const NEXT_LIFECYCLE_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

export interface OrderTransitionEvent {
  orderId: string;
  userId: string;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  note: string;
  timestamp: string;
}

/**
 * Deterministic order lifecycle simulator:
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 * Persists every state transition inside PostgreSQL and emits events for SSE streams.
 */
export class OrderSimulator extends EventEmitter {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: () => Date = () => new Date()
  ) {
    super();
  }

  async transitionOrder(
    orderId: string,
    targetStatus: OrderStatus,
    actor = "system:simulator",
    note?: string
  ): Promise<OrderTransitionEvent> {
    const now = this.clock();

    const event = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
      }

      const fromStatus = order.status as OrderStatus;
      if (!ALLOWED_ORDER_TRANSITIONS[fromStatus].includes(targetStatus)) {
        throw new ConflictError(
          "INVALID_ORDER_TRANSITION",
          `Invalid state transition from "${fromStatus}" to "${targetStatus}".`
        );
      }

      const updated = await tx.order.updateMany({
        where: { id: orderId, status: fromStatus },
        data: {
          status: targetStatus,
          ...(targetStatus === "DELIVERED" ? { deliveredAt: now } : {}),
          ...(targetStatus === "CANCELLED" ? { cancelledAt: now } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictError(
          "ORDER_STATUS_CHANGED",
          "Order status changed concurrently; transition aborted."
        );
      }

      const finalNote =
        note ?? `Order transitioned from ${fromStatus} to ${targetStatus}.`;

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          fromStatus,
          toStatus: targetStatus,
          note: finalNote,
          changedBy: actor,
          createdAt: now,
        },
      });

      return {
        orderId,
        userId: order.userId,
        fromStatus,
        toStatus: targetStatus,
        note: finalNote,
        timestamp: now.toISOString(),
      };
    }, { maxWait: 10000, timeout: 20000 });

    this.emit("order:transition", event);
    return event;
  }

  async advanceOrder(
    orderId: string,
    actor = "system:simulator"
  ): Promise<OrderTransitionEvent> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });
    if (!order) {
      throw new NotFoundError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
    }
    const current = order.status as OrderStatus;
    const next = NEXT_LIFECYCLE_STATUS[current];
    if (!next) {
      throw new ConflictError(
        "ORDER_TERMINAL_STATE",
        `Order is already in terminal state "${current}".`
      );
    }
    return this.transitionOrder(orderId, next, actor);
  }
}

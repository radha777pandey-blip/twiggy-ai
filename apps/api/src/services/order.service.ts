import crypto from "node:crypto";
import type { PrismaClient } from "@twiggy/database";
import {
  calculateCartPricing,
  calculateOrderEta,
  evaluateRestaurantAvailability,
  getDefaultCoordinatesForCity,
  ALLOWED_ORDER_TRANSITIONS,
  type OrderStatus,
} from "@twiggy/shared";
import {
  checkBudget,
  requiresExtraHighValueConfirmation,
  validateDishForUser,
} from "@twiggy/guardrails";
import { z } from "zod";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from "../errors.js";

export const PreviewOrderInputSchema = z.object({
  addressId: z.string().min(1).optional(),
  budgetLimit: z.number().int().positive().max(100000).optional(),
});

export const PlaceOrderInputSchema = z.object({
  confirmationId: z.string().trim().min(16, "Invalid confirmation ID"),
  addressId: z.string().min(1).optional(),
  highValueConfirmed: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

export const CancelOrderInputSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export interface CanonicalCartSnapshot {
  restaurantId: string;
  addressKey: string;
  items: Array<{
    dishId: string;
    quantity: number;
    unitPrice: number;
  }>;
}

export function computeCartHash(snapshot: CanonicalCartSnapshot): string {
  const canonical = JSON.stringify({
    restaurantId: snapshot.restaurantId,
    addressKey: snapshot.addressKey,
    items: [...snapshot.items].sort((a, b) => a.dishId.localeCompare(b.dishId)),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function generateConfirmationToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

const TX_OPTIONS = { maxWait: 10000, timeout: 25000 } as const;

export class OrderService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly confirmationTtlSeconds: number = 300,
    private readonly clock: () => Date = () => new Date(),
    private readonly enforceOpenHours: boolean = true
  ) {}

  private async resolveAddress(
    tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0],
    userId: string,
    addressId: string | undefined,
    fallbackCity: string,
    defaultAddressId: string | null
  ) {
    const targetId = addressId ?? defaultAddressId;
    if (targetId) {
      const addr = await tx.address.findUnique({ where: { id: targetId } });
      if (!addr || addr.userId !== userId) {
        throw new ForbiddenError(
          "INVALID_ADDRESS",
          "Delivery address does not exist or does not belong to you."
        );
      }
      return {
        id: addr.id,
        label: addr.label,
        line1: addr.line1,
        line2: addr.line2,
        city: addr.city,
        pincode: addr.pincode,
        lat: addr.lat,
        lng: addr.lng,
        addressKey: `${addr.id}:${addr.lat.toFixed(5)},${addr.lng.toFixed(5)}`,
      };
    }
    const coords = getDefaultCoordinatesForCity(fallbackCity);
    return {
      id: null,
      label: "Default",
      line1: `${fallbackCity} City Center`,
      line2: null,
      city: fallbackCity,
      pincode: null,
      lat: coords.lat,
      lng: coords.lng,
      addressKey: `city:${fallbackCity}:${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`,
    };
  }

  async previewOrder(
    userId: string,
    rawInput: z.infer<typeof PreviewOrderInputSchema> = {}
  ) {
    const input = PreviewOrderInputSchema.parse(rawInput);
    const now = this.clock();

    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.userProfile.findUnique({
        where: { userId },
      });
      if (!profile) {
        throw new NotFoundError("PROFILE_NOT_FOUND", "User profile not found.");
      }

      const cart = await tx.cart.findUnique({
        where: { userId },
        include: {
          restaurant: true,
          items: {
            include: { dish: { include: { allergens: true } } },
            orderBy: { dishId: "asc" },
          },
        },
      });

      if (!cart || !cart.restaurant || cart.items.length === 0) {
        throw new UnprocessableError("EMPTY_CART", "Your cart is empty.");
      }

      const availability = evaluateRestaurantAvailability(cart.restaurant, now, {
        enforceSchedule: this.enforceOpenHours,
      });
      if (!availability.available) {
        throw new UnprocessableError(
          availability.reason ?? "RESTAURANT_CLOSED",
          availability.message ?? "Restaurant is closed and cannot accept orders."
        );
      }

      // Revalidate every cart item against current profile & restaurant
      for (const item of cart.items) {
        if (item.dish.restaurantId !== cart.restaurant.id) {
          throw new ConflictError(
            "CROSS_RESTAURANT_CART",
            "Cart contains mismatched restaurant items."
          );
        }
        const safety = validateDishForUser(
          { diet: profile.diet, allergens: profile.allergens },
          {
            name: item.dish.name,
            vegType: item.dish.vegType,
            jainFriendly: item.dish.jainFriendly,
            allergens: item.dish.allergens.map((a) => a.allergen),
            allergensKnown: item.dish.allergensKnown,
          },
          { isOpen: cart.restaurant.isOpen, name: cart.restaurant.name }
        );
        if (!safety.allowed) {
          throw new UnprocessableError(
            safety.code ?? "SAFETY_VIOLATION",
            safety.reason ?? `Dish "${item.dish.name}" failed safety validation.`
          );
        }
      }

      const address = await this.resolveAddress(
        tx,
        userId,
        input.addressId,
        profile.city,
        profile.defaultAddressId
      );

      const eta = calculateOrderEta(
        { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        { lat: address.lat, lng: address.lng },
        cart.items.map((i) => ({
          prepMinutes: i.dish.prepMinutes,
          quantity: i.quantity,
        }))
      );

      const pricing = calculateCartPricing(
        cart.items.map((i) => ({
          unitPrice: i.dish.price,
          quantity: i.quantity,
        })),
        eta.distanceKm
      );

      const effectiveBudget = input.budgetLimit ?? profile.defaultBudget;
      const budgetDecision = checkBudget(pricing.total, effectiveBudget);
      const highValueRequiresExtraConfirm =
        requiresExtraHighValueConfirmation(pricing.total);

      const cartHash = computeCartHash({
        restaurantId: cart.restaurant.id,
        addressKey: address.addressKey,
        items: cart.items.map((i) => ({
          dishId: i.dishId,
          quantity: i.quantity,
          unitPrice: i.dish.price,
        })),
      });

      const expiresAt = new Date(
        now.getTime() + this.confirmationTtlSeconds * 1000
      );
      const token = generateConfirmationToken();

      // Supersede prior unconsumed confirmations for this cart
      await tx.orderConfirmation.updateMany({
        where: {
          cartId: cart.id,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: now },
      });

      await tx.orderConfirmation.create({
        data: {
          token,
          userId,
          cartId: cart.id,
          cartVersion: cart.version,
          cartHash,
          subtotal: pricing.subtotal,
          deliveryFee: pricing.deliveryFee,
          taxes: pricing.taxes,
          total: pricing.total,
          highValueRequiresExtraConfirm,
          highValueConfirmed: false,
          expiresAt,
        },
      });

      return {
        confirmationId: token,
        expiresAt: expiresAt.toISOString(),
        ttlSeconds: this.confirmationTtlSeconds,
        cartVersion: cart.version,
        restaurant: {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          cuisine: cart.restaurant.cuisine,
          city: cart.restaurant.city,
        },
        deliveryAddress: {
          id: address.id,
          label: address.label,
          line1: address.line1,
          line2: address.line2,
          city: address.city,
          pincode: address.pincode,
        },
        items: cart.items.map((i) => ({
          dishId: i.dishId,
          name: i.dish.name,
          vegType: i.dish.vegType,
          jainFriendly: i.dish.jainFriendly,
          quantity: i.quantity,
          unitPrice: i.dish.price,
          lineTotal: i.dish.price * i.quantity,
        })),
        pricing,
        eta,
        budgetCheck: {
          budgetLimit: effectiveBudget ?? null,
          withinBudget: budgetDecision.allowed,
          message: budgetDecision.reason ?? null,
        },
        highValueRequiresExtraConfirm,
      };
    }, TX_OPTIONS);
  }

  async placeOrder(
    userId: string,
    rawInput: z.infer<typeof PlaceOrderInputSchema>
  ) {
    const input = PlaceOrderInputSchema.parse(rawInput);
    const now = this.clock();

    return this.prisma.$transaction(async (tx) => {
      // Idempotency shortcut for safely retrying the exact same placement request
      if (input.idempotencyKey) {
        const existingByKey = await tx.order.findFirst({
          where: { idempotencyKey: input.idempotencyKey, userId },
          include: {
            restaurant: true,
            items: true,
            statusHistory: { orderBy: { createdAt: "asc" } },
          },
        });
        if (existingByKey) {
          return this.formatOrder(existingByKey);
        }
      }

      const confirmation = await tx.orderConfirmation.findUnique({
        where: { token: input.confirmationId },
      });
      if (!confirmation) {
        throw new BadRequestError(
          "INVALID_CONFIRMATION",
          "Order confirmation ID is invalid. Call preview_order first."
        );
      }
      if (confirmation.userId !== userId) {
        throw new ForbiddenError(
          "CONFIRMATION_OWNERSHIP_ERROR",
          "This confirmation ID does not belong to your account."
        );
      }
      if (confirmation.consumedAt) {
        throw new ConflictError(
          "CONFIRMATION_ALREADY_USED",
          "This confirmation ID has already been used."
        );
      }
      if (confirmation.invalidatedAt) {
        throw new ConflictError(
          "CONFIRMATION_INVALIDATED",
          "Your cart changed after preview. Request a fresh preview before ordering."
        );
      }
      if (confirmation.expiresAt.getTime() <= now.getTime()) {
        throw new UnprocessableError(
          "CONFIRMATION_EXPIRED",
          "This order confirmation has expired. Request a fresh preview before ordering."
        );
      }

      if (confirmation.highValueRequiresExtraConfirm && !input.highValueConfirmed) {
        throw new UnprocessableError(
          "HIGH_VALUE_CONFIRMATION_REQUIRED",
          `Orders above ₹2000 (this order is ₹${confirmation.total}) require additional explicit confirmation.`
        );
      }

      // Atomically consume confirmation so concurrent requests CANNOT both win
      const consumed = await tx.orderConfirmation.updateMany({
        where: {
          id: confirmation.id,
          userId,
          consumedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          consumedAt: now,
          highValueConfirmed: confirmation.highValueRequiresExtraConfirm
            ? input.highValueConfirmed
            : false,
        },
      });
      if (consumed.count !== 1) {
        throw new ConflictError(
          "CONFIRMATION_CONFLICT",
          "This confirmation ID could not be consumed because it was already used, invalidated, or expired."
        );
      }

      const profile = await tx.userProfile.findUnique({ where: { userId } });
      if (!profile) {
        throw new NotFoundError("PROFILE_NOT_FOUND", "User profile not found.");
      }

      const cart = await tx.cart.findUnique({
        where: { id: confirmation.cartId },
        include: {
          restaurant: true,
          items: {
            include: { dish: { include: { allergens: true } } },
            orderBy: { dishId: "asc" },
          },
        },
      });
      if (!cart || cart.userId !== userId || !cart.restaurant || cart.items.length === 0) {
        throw new UnprocessableError("EMPTY_CART", "Cart is empty or unavailable.");
      }
      if (cart.version !== confirmation.cartVersion) {
        throw new ConflictError(
          "CART_VERSION_MISMATCH",
          "Your cart changed after preview. Request a fresh preview before ordering."
        );
      }

      const availability = evaluateRestaurantAvailability(cart.restaurant, now, {
        enforceSchedule: this.enforceOpenHours,
      });
      if (!availability.available) {
        throw new UnprocessableError(
          availability.reason ?? "RESTAURANT_CLOSED",
          availability.message ?? "Restaurant is closed and cannot accept orders."
        );
      }

      for (const item of cart.items) {
        const safety = validateDishForUser(
          { diet: profile.diet, allergens: profile.allergens },
          {
            name: item.dish.name,
            vegType: item.dish.vegType,
            jainFriendly: item.dish.jainFriendly,
            allergens: item.dish.allergens.map((a) => a.allergen),
            allergensKnown: item.dish.allergensKnown,
          },
          { isOpen: cart.restaurant.isOpen, name: cart.restaurant.name }
        );
        if (!safety.allowed) {
          throw new UnprocessableError(
            safety.code ?? "SAFETY_VIOLATION",
            safety.reason ?? "Cart item failed final safety revalidation."
          );
        }
      }

      const address = await this.resolveAddress(
        tx,
        userId,
        input.addressId,
        profile.city,
        profile.defaultAddressId
      );

      const currentHash = computeCartHash({
        restaurantId: cart.restaurant.id,
        addressKey: address.addressKey,
        items: cart.items.map((i) => ({
          dishId: i.dishId,
          quantity: i.quantity,
          unitPrice: i.dish.price,
        })),
      });
      if (currentHash !== confirmation.cartHash) {
        throw new ConflictError(
          "CART_SNAPSHOT_MISMATCH",
          "Cart contents, prices, or delivery address changed after preview. Please preview again."
        );
      }

      const eta = calculateOrderEta(
        { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        { lat: address.lat, lng: address.lng },
        cart.items.map((i) => ({
          prepMinutes: i.dish.prepMinutes,
          quantity: i.quantity,
        }))
      );

      const pricing = calculateCartPricing(
        cart.items.map((i) => ({
          unitPrice: i.dish.price,
          quantity: i.quantity,
        })),
        eta.distanceKm
      );

      const order = await tx.order.create({
        data: {
          userId,
          restaurantId: cart.restaurant.id,
          deliveryAddressId: address.id,
          deliveryAddressSnapshot: {
            label: address.label,
            line1: address.line1,
            line2: address.line2,
            city: address.city,
            pincode: address.pincode,
            lat: address.lat,
            lng: address.lng,
          },
          status: "PLACED",
          subtotal: pricing.subtotal,
          deliveryFee: pricing.deliveryFee,
          taxes: pricing.taxes,
          total: pricing.total,
          estimatedMinutes: eta.estimatedMinutes,
          prepMinutes: eta.prepMinutes,
          travelMinutes: eta.travelMinutes,
          distanceKm: eta.distanceKm,
          confirmationId: confirmation.id,
          idempotencyKey: input.idempotencyKey ?? null,
          placedAt: now,
          items: {
            create: cart.items.map((i) => ({
              dishId: i.dishId,
              dishNameSnapshot: i.dish.name,
              vegTypeSnapshot: i.dish.vegType,
              jainFriendlySnapshot: i.dish.jainFriendly,
              unitPriceSnapshot: i.dish.price,
              prepMinutesSnapshot: i.dish.prepMinutes,
              quantity: i.quantity,
              lineTotalSnapshot: i.dish.price * i.quantity,
            })),
          },
          statusHistory: {
            create: {
              fromStatus: null,
              toStatus: "PLACED",
              note: "Order placed after explicit user confirmation.",
              changedBy: userId,
              createdAt: now,
            },
          },
        },
        include: {
          restaurant: true,
          items: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
        },
      });

      // Clear cart and bump version atomically
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: null, version: { increment: 1 } },
      });

      return this.formatOrder(order);
    }, TX_OPTIONS);
  }

  async listOrders(userId: string) {
    const orders = await this.prisma.order.findMany({
      where: { userId },
      include: {
        restaurant: true,
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
      orderBy: { placedAt: "desc" },
    });
    return orders.map((o) => this.formatOrder(o));
  }

  async getOrder(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        restaurant: true,
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!order) {
      throw new NotFoundError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
    }
    if (order.userId !== userId) {
      throw new ForbiddenError("FORBIDDEN", "You do not have access to this order.");
    }
    return this.formatOrder(order);
  }

  async cancelOrder(
    userId: string,
    orderId: string,
    rawInput: z.infer<typeof CancelOrderInputSchema> = {}
  ) {
    const input = CancelOrderInputSchema.parse(rawInput);
    const now = this.clock();

    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundError("ORDER_NOT_FOUND", `Order "${orderId}" not found.`);
      }
      if (order.userId !== userId) {
        throw new ForbiddenError("FORBIDDEN", "You do not have access to this order.");
      }

      const currentStatus = order.status as OrderStatus;
      if (!ALLOWED_ORDER_TRANSITIONS[currentStatus].includes("CANCELLED")) {
        throw new ConflictError(
          "INVALID_ORDER_TRANSITION",
          `Order in status "${currentStatus}" cannot be cancelled. Cancellation is only allowed while PLACED or ACCEPTED.`
        );
      }

      const updated = await tx.order.updateMany({
        where: { id: order.id, status: currentStatus },
        data: {
          status: "CANCELLED",
          cancelReason: input.reason ?? "Cancelled by user",
          cancelledAt: now,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictError(
          "ORDER_STATUS_CHANGED",
          "Order status changed concurrently; please refresh and try again."
        );
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: currentStatus,
          toStatus: "CANCELLED",
          note: input.reason ?? "Cancelled by user",
          changedBy: userId,
          createdAt: now,
        },
      });

      const full = await tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          restaurant: true,
          items: true,
          statusHistory: { orderBy: { createdAt: "asc" } },
        },
      });
      return this.formatOrder(full);
    }, TX_OPTIONS);
  }

  private formatOrder(order: {
    id: string;
    restaurantId: string;
    status: string;
    subtotal: number;
    deliveryFee: number;
    taxes: number;
    total: number;
    estimatedMinutes: number;
    prepMinutes: number;
    travelMinutes: number;
    distanceKm: number;
    deliveryAddressSnapshot: unknown;
    cancelReason: string | null;
    cancelledAt: Date | null;
    deliveredAt: Date | null;
    placedAt: Date;
    updatedAt: Date;
    restaurant: { id: string; name: string; cuisine: string; city: string };
    items: Array<{
      id: string;
      dishId: string;
      dishNameSnapshot: string;
      vegTypeSnapshot: string;
      jainFriendlySnapshot: boolean;
      unitPriceSnapshot: number;
      prepMinutesSnapshot: number;
      quantity: number;
      lineTotalSnapshot: number;
    }>;
    statusHistory: Array<{
      id: string;
      fromStatus: string | null;
      toStatus: string;
      note: string | null;
      changedBy: string;
      createdAt: Date;
    }>;
  }) {
    return {
      id: order.id,
      status: order.status,
      restaurant: {
        id: order.restaurant.id,
        name: order.restaurant.name,
        cuisine: order.restaurant.cuisine,
        city: order.restaurant.city,
      },
      deliveryAddress: order.deliveryAddressSnapshot,
      items: order.items.map((i) => ({
        dishId: i.dishId,
        name: i.dishNameSnapshot,
        vegType: i.vegTypeSnapshot,
        jainFriendly: i.jainFriendlySnapshot,
        unitPrice: i.unitPriceSnapshot,
        prepMinutes: i.prepMinutesSnapshot,
        quantity: i.quantity,
        lineTotal: i.lineTotalSnapshot,
      })),
      pricing: {
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        taxes: order.taxes,
        total: order.total,
      },
      eta: {
        distanceKm: order.distanceKm,
        prepMinutes: order.prepMinutes,
        travelMinutes: order.travelMinutes,
        estimatedMinutes: order.estimatedMinutes,
      },
      cancelReason: order.cancelReason,
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
      deliveredAt: order.deliveredAt?.toISOString() ?? null,
      placedAt: order.placedAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      statusHistory: order.statusHistory.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        note: h.note,
        changedBy: h.changedBy,
        timestamp: h.createdAt.toISOString(),
      })),
    };
  }
}

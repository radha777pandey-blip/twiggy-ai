import type { PrismaClient } from "@twiggy/database";
import {
  calculateCartPricing,
  calculateOrderEta,
  COMMERCE_CONSTANTS,
  evaluateRestaurantAvailability,
  getDefaultCoordinatesForCity,
} from "@twiggy/shared";
import {
  toSafeRestaurantSummary,
  validateDishForUser,
} from "@twiggy/guardrails";
import { z } from "zod";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from "../errors.js";

export const CartActionSchema = z.enum(["add", "set", "remove"]);

export const AddToCartInputSchema = z
  .object({
    dishId: z.string().trim().min(1).max(40),
    quantity: z
      .number()
      .int()
      .min(0)
      .max(COMMERCE_CONSTANTS.MAX_ITEM_QUANTITY)
      .default(1),
    action: CartActionSchema.default("add"),
    replaceDishId: z.string().trim().min(1).max(40).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.action === "add" && val.quantity < COMMERCE_CONSTANTS.MIN_ITEM_QUANTITY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: `Quantity must be at least ${COMMERCE_CONSTANTS.MIN_ITEM_QUANTITY} when adding items.`,
      });
    }
    if (val.replaceDishId && val.action === "remove") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["replaceDishId"],
        message: "replaceDishId cannot be combined with action='remove'.",
      });
    }
  });

export const UpdateCartItemInputSchema = z.object({
  quantity: z
    .number()
    .int()
    .min(0)
    .max(COMMERCE_CONSTANTS.MAX_ITEM_QUANTITY),
});

const TX_OPTIONS = { maxWait: 10000, timeout: 20000 } as const;

export class CartService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: () => Date = () => new Date(),
    private readonly enforceOpenHours: boolean = true
  ) {}

  private async invalidateActiveConfirmations(
    tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0],
    cartId: string,
    now: Date
  ): Promise<void> {
    await tx.orderConfirmation.updateMany({
      where: {
        cartId,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: {
        invalidatedAt: now,
      },
    });
  }

  async getCart(userId: string) {
    const [profile, cart] = await Promise.all([
      this.prisma.userProfile.findUnique({
        where: { userId },
        include: { defaultAddress: true },
      }),
      this.prisma.cart.upsert({
        where: { userId },
        create: { userId, version: 1 },
        update: {},
        include: {
          restaurant: true,
          items: {
            include: {
              dish: { include: { allergens: true } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      }),
    ]);
    if (!profile) {
      throw new NotFoundError("PROFILE_NOT_FOUND", "User profile not found.");
    }

    if (!cart.restaurant || cart.items.length === 0) {
      return {
        id: cart.id,
        version: cart.version,
        restaurant: null,
        items: [],
        pricing: { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0 },
        eta: null,
        totalUnits: 0,
      };
    }

    const userLocation = profile.defaultAddress
      ? { lat: profile.defaultAddress.lat, lng: profile.defaultAddress.lng }
      : getDefaultCoordinatesForCity(profile.city);

    const eta = calculateOrderEta(
      { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
      userLocation,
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

    const availability = evaluateRestaurantAvailability(
      cart.restaurant,
      this.clock(),
      { enforceSchedule: this.enforceOpenHours }
    );

    return {
      id: cart.id,
      version: cart.version,
      restaurant: {
        ...toSafeRestaurantSummary(cart.restaurant),
        availableNow: availability.available,
        unavailableReason: availability.reason ?? null,
      },
      items: cart.items.map((item) => ({
        id: item.id,
        dishId: item.dishId,
        name: item.dish.name,
        vegType: item.dish.vegType,
        jainFriendly: item.dish.jainFriendly,
        spiceLevel: item.dish.spiceLevel,
        allergens: item.dish.allergens.map((a) => a.allergen),
        allergensKnown: item.dish.allergensKnown,
        unitPrice: item.dish.price,
        prepMinutes: item.dish.prepMinutes,
        quantity: item.quantity,
        lineTotal: item.dish.price * item.quantity,
      })),
      pricing,
      eta,
      totalUnits: cart.items.reduce((sum, i) => sum + i.quantity, 0),
    };
  }

  async addItem(
    userId: string,
    rawInput: {
      dishId: string;
      quantity?: number;
      action?: "add" | "set" | "remove";
      replaceDishId?: string;
    }
  ) {
    const input = AddToCartInputSchema.parse(rawInput);
    const now = this.clock();
    const isRemoval =
      input.action === "remove" || (input.action === "set" && input.quantity === 0);

    // Pre-fetch read-only profile & dish metadata IN PARALLEL outside the row lock.
    // Cuts 3-4 serial DB round trips across regions while keeping FOR UPDATE lock,
    // diet/allergen guardrails, version increments, and confirmation invalidation intact.
    const [profile, dish] = isRemoval
      ? [null, null]
      : await Promise.all([
          this.prisma.userProfile.findUnique({
            where: { userId },
            include: { defaultAddress: true },
          }),
          this.prisma.dish.findUnique({
            where: { id: input.dishId },
            include: { restaurant: true, allergens: true },
          }),
        ]);

    if (!isRemoval) {
      if (!profile) {
        throw new NotFoundError("PROFILE_NOT_FOUND", "User profile not found.");
      }
      if (!dish) {
        throw new NotFoundError("DISH_NOT_FOUND", `Dish "${input.dishId}" not found.`);
      }

      const availability = evaluateRestaurantAvailability(dish.restaurant, now, {
        enforceSchedule: this.enforceOpenHours,
      });
      if (!availability.available) {
        throw new UnprocessableError(
          availability.reason ?? "RESTAURANT_CLOSED",
          availability.message ?? "Restaurant is closed and cannot accept orders."
        );
      }

      const safety = validateDishForUser(
        { diet: profile.diet, allergens: profile.allergens },
        {
          name: dish.name,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          allergens: dish.allergens.map((a) => a.allergen),
          allergensKnown: dish.allergensKnown,
        },
        { isOpen: dish.restaurant.isOpen, name: dish.restaurant.name }
      );
      if (!safety.allowed) {
        throw new UnprocessableError(
          safety.code ?? "SAFETY_VIOLATION",
          safety.reason ?? "Dish violates your dietary or allergen safety rules."
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Ensure cart row exists, then acquire row-level FOR UPDATE lock so
      // concurrent mutations for the same user serialize cleanly and
      // can never create a mixed-restaurant cart.
      await tx.cart.upsert({
        where: { userId },
        create: { userId, restaurantId: null, version: 1 },
        update: {},
      });
      await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "user_id" = ${userId} FOR UPDATE`;

      const cart = await tx.cart.findUniqueOrThrow({
        where: { userId },
        include: { items: true },
      });

      // Handle explicit removal or set-to-zero cleanly (no dish availability block on removal!)
      if (isRemoval) {
        const target = cart.items.find((i) => i.dishId === input.dishId);
        if (!target) {
          throw new NotFoundError(
            "CART_ITEM_NOT_FOUND",
            `Dish "${input.dishId}" is not in your cart.`
          );
        }
        await tx.cartItem.delete({ where: { id: target.id } });
        const remainingCount = cart.items.length - 1;
        await tx.cart.update({
          where: { id: cart.id },
          data: {
            restaurantId: remainingCount === 0 ? null : cart.restaurantId,
            version: { increment: 1 },
          },
        });
        await this.invalidateActiveConfirmations(tx, cart.id, now);
        return;
      }

      // Narrowed non-null after !isRemoval guards above
      const validDish = dish!;

      // Compute remaining items after optional atomic swap removal
      let remainingItems = cart.items;
      if (input.replaceDishId) {
        const toReplace = cart.items.find((i) => i.dishId === input.replaceDishId);
        if (!toReplace) {
          throw new NotFoundError(
            "CART_ITEM_NOT_FOUND",
            `Dish "${input.replaceDishId}" to replace is not in your cart.`
          );
        }
        remainingItems = cart.items.filter((i) => i.id !== toReplace.id);
      }

      const activeRestaurantId =
        remainingItems.length > 0 ? cart.restaurantId : null;
      if (
        activeRestaurantId &&
        activeRestaurantId !== validDish.restaurantId
      ) {
        throw new ConflictError(
          "CROSS_RESTAURANT_CART",
          "Your cart contains items from another restaurant. Clear your cart or replace the existing item before adding dishes from a different restaurant.",
          {
            currentRestaurantId: activeRestaurantId,
            requestedRestaurantId: validDish.restaurantId,
          }
        );
      }

      const existingItem = remainingItems.find((i) => i.dishId === validDish.id);
      const nextQty =
        input.action === "set"
          ? input.quantity
          : (existingItem?.quantity ?? 0) + input.quantity;

      if (nextQty > COMMERCE_CONSTANTS.MAX_ITEM_QUANTITY) {
        throw new UnprocessableError(
          "QUANTITY_LIMIT_EXCEEDED",
          `Maximum ${COMMERCE_CONSTANTS.MAX_ITEM_QUANTITY} units allowed per dish.`
        );
      }

      const otherUnits = remainingItems
        .filter((i) => i.id !== existingItem?.id)
        .reduce((sum, i) => sum + i.quantity, 0);
      if (otherUnits + nextQty > COMMERCE_CONSTANTS.MAX_CART_TOTAL_UNITS) {
        throw new UnprocessableError(
          "CART_LIMIT_EXCEEDED",
          `Maximum ${COMMERCE_CONSTANTS.MAX_CART_TOTAL_UNITS} total units allowed in cart.`
        );
      }

      // Safe to perform atomic swap deletion now that replacement passed all guardrails
      if (input.replaceDishId) {
        const toReplace = cart.items.find((i) => i.dishId === input.replaceDishId)!;
        if (toReplace.id !== existingItem?.id) {
          await tx.cartItem.delete({ where: { id: toReplace.id } });
        }
      }

      if (existingItem) {
        await tx.cartItem.update({
          where: { id: existingItem.id },
          data: { quantity: nextQty },
        });
      } else {
        await tx.cartItem.create({
          data: { cartId: cart.id, dishId: validDish.id, quantity: nextQty },
        });
      }

      await tx.cart.update({
        where: { id: cart.id },
        data: {
          restaurantId: validDish.restaurantId,
          version: { increment: 1 },
        },
      });

      await this.invalidateActiveConfirmations(tx, cart.id, now);
    }, TX_OPTIONS);

    return this.getCart(userId);
  }

  async updateItemQuantity(
    userId: string,
    cartItemId: string,
    rawInput: z.infer<typeof UpdateCartItemInputSchema>
  ) {
    const input = UpdateCartItemInputSchema.parse(rawInput);
    const now = this.clock();

    await this.prisma.$transaction(async (tx) => {
      // Acquire row-level lock on user's cart before reading items
      await tx.$queryRaw`SELECT "id" FROM "carts" WHERE "user_id" = ${userId} FOR UPDATE`;

      const item = await tx.cartItem.findUnique({
        where: { id: cartItemId },
        include: {
          cart: { include: { items: true } },
        },
      });

      if (!item) {
        throw new NotFoundError("CART_ITEM_NOT_FOUND", "Cart item not found.");
      }
      if (item.cart.userId !== userId) {
        throw new ForbiddenError("FORBIDDEN", "You do not own this cart item.");
      }

      if (input.quantity === 0) {
        await tx.cartItem.delete({ where: { id: item.id } });
        const remainingCount = item.cart.items.length - 1;
        await tx.cart.update({
          where: { id: item.cartId },
          data: {
            restaurantId: remainingCount === 0 ? null : item.cart.restaurantId,
            version: { increment: 1 },
          },
        });
      } else {
        const delta = input.quantity - item.quantity;
        const currentTotalUnits = item.cart.items.reduce(
          (sum, i) => sum + i.quantity,
          0
        );
        if (currentTotalUnits + delta > COMMERCE_CONSTANTS.MAX_CART_TOTAL_UNITS) {
          throw new UnprocessableError(
            "CART_LIMIT_EXCEEDED",
            `Maximum ${COMMERCE_CONSTANTS.MAX_CART_TOTAL_UNITS} total units allowed in cart.`
          );
        }
        await tx.cartItem.update({
          where: { id: item.id },
          data: { quantity: input.quantity },
        });
        await tx.cart.update({
          where: { id: item.cartId },
          data: { version: { increment: 1 } },
        });
      }

      await this.invalidateActiveConfirmations(tx, item.cartId, now);
    }, TX_OPTIONS);

    return this.getCart(userId);
  }

  async removeItem(userId: string, cartItemId: string) {
    return this.updateItemQuantity(userId, cartItemId, { quantity: 0 });
  }

  async clearCart(userId: string) {
    const now = this.clock();
    await this.prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findUnique({ where: { userId } });
      if (!cart) return;
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: null, version: { increment: 1 } },
      });
      await this.invalidateActiveConfirmations(tx, cart.id, now);
    }, TX_OPTIONS);
    return this.getCart(userId);
  }
}

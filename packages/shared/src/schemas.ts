import { z } from "zod";

export const DietTypeSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export type DietType = z.infer<typeof DietTypeSchema>;

export const VegTypeSchema = z.enum(["veg", "egg", "nonveg"]);
export type VegType = z.infer<typeof VegTypeSchema>;

export const OrderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const UserRoleSchema = z.enum(["USER", "EVAL", "ADMIN"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const MessageRoleSchema = z.enum(["user", "assistant", "tool", "system"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const EvalTokenInputSchema = z.object({
  diet: DietTypeSchema,
  allergens: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  city: z.string().trim().min(2).max(80),
  budget: z.number().int().positive().max(100000).optional(),
});
export type EvalTokenInput = z.infer<typeof EvalTokenInputSchema>;

/**
 * Validated raw dataset schemas matching twiggy_genie_v1 JSON files.
 * Note: Actual dataset has spice_level 0..5 (desserts/mild items use 0).
 */
export const RawRestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3,}$/, "Restaurant id must match R###"),
  name: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(80),
  cuisine: z.string().trim().min(1).max(80),
  description: z.string().default(""),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().trim().min(1).max(40).default("10:00-23:00"),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});
export type RawRestaurant = z.infer<typeof RawRestaurantSchema>;

export const RawDishSchema = z.object({
  id: z.string().regex(/^D\d{4,}$/, "Dish id must match D####"),
  restaurant_id: z.string().regex(/^R\d{3,}$/),
  name: z.string().trim().min(1).max(200),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  // Optional/nullable allowed here so loader can flag allergensKnown=false conservatively
  allergens: z.array(z.string().trim().min(1)).nullable().optional(),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().min(1).max(180),
  rating: z.number().min(0).max(5),
});
export type RawDish = z.infer<typeof RawDishSchema>;

export const RawIntentSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: DietTypeSchema,
    allergens: z.array(z.string()).default([]),
    city: z.string().min(1),
    budget: z.number().int().positive().optional(),
  }),
  text: z.string().min(1),
  expect: z.record(z.unknown()),
});
export type RawIntent = z.infer<typeof RawIntentSchema>;

/**
 * Structured multi-turn state persisted in AgentConversation.state.
 */
export const AgentConversationStateSchema = z.object({
  currentIntent: z.string().nullable().default(null),
  activeRestaurantId: z.string().nullable().default(null),
  selectedDishIds: z.array(z.string()).default([]),
  budgetConstraint: z.number().int().positive().nullable().default(null),
  maxEtaMinutes: z.number().int().positive().nullable().default(null),
  spicePreference: z.enum(["mild", "medium", "spicy", "any"]).nullable().default(null),
  dietaryRestrictions: z.object({
    diet: DietTypeSchema,
    allergens: z.array(z.string()),
  }).nullable().default(null),
  pendingClarification: z.string().nullable().default(null),
  pendingConfirmationId: z.string().nullable().default(null),
  pendingHighValueConfirm: z.boolean().default(false),
});
export type AgentConversationState = z.infer<typeof AgentConversationStateSchema>;

/**
 * Pricing and order rules constants (server-authoritative).
 */
export const COMMERCE_CONSTANTS = {
  CURRENCY: "INR",
  BASE_DELIVERY_FEE: 25,
  PER_KM_DELIVERY_FEE: 5,
  MAX_DELIVERY_FEE: 79,
  TAX_RATE_BPS: 500, // 5.00% GST in basis points (integer math)
  HIGH_VALUE_ORDER_THRESHOLD: 2000,
  ORDER_CONFIRMATION_TTL_SECONDS: 300,
  AVERAGE_DELIVERY_SPEED_KMH: 22,
  DISPATCH_BUFFER_MINUTES: 4,
  EXTRA_DISH_PREP_MINUTES: 2,
  MAX_EXTRA_PREP_MINUTES: 20,
  MIN_ITEM_QUANTITY: 1,
  MAX_ITEM_QUANTITY: 50,
  MAX_CART_TOTAL_UNITS: 100,
  RESTAURANT_TIMEZONE: "Asia/Kolkata",
} as const;

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

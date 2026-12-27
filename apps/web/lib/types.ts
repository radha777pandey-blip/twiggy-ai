export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface Address {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  pincode: string | null;
  lat: number;
  lng: number;
  isDefault: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: "USER" | "EVAL" | "ADMIN";
  diet: DietType;
  allergens: string[];
  city: string;
  defaultBudget: number | null;
  defaultAddressId: string | null;
  defaultAddress: Address | null;
  addresses: Address[];
  isEvalUser: boolean;
}

export interface TopDish {
  id: string;
  name: string;
  price: number;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  prepMinutes: number;
  estimatedEtaMinutes: number;
  rating: number;
  allergens: string[];
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  safeDescription: string;
  untrustedContentFlagged: boolean;
  availableNow: boolean;
  unavailableReason: string | null;
  distanceKm: number;
  travelMinutes: number;
  estimatedEtaMinutes: number;
  matchingDishCount: number;
  minDishPrice: number | null;
  topDishes: TopDish[];
}

export interface MenuDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergensKnown: boolean;
  price: number;
  prepMinutes: number;
  estimatedEtaMinutes: number;
  rating: number;
  isSafeForUser: boolean;
  safetyWarning: string | null;
}

export interface MenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
    safeDescription: string;
    untrustedContentFlagged: boolean;
    availableNow: boolean;
    unavailableReason: string | null;
    distanceKm: number;
    travelMinutes: number;
  };
  dishes: MenuDish[];
  totalDishes: number;
}

export interface PricingBreakdown {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
}

export interface EtaBreakdown {
  distanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  estimatedMinutes: number;
}

export interface CartItem {
  id: string;
  dishId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergensKnown: boolean;
  unitPrice: number;
  prepMinutes: number;
  quantity: number;
  lineTotal: number;
}

export interface CartResponse {
  id: string;
  version: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
    safeDescription: string;
    untrustedContentFlagged: boolean;
    availableNow: boolean;
    unavailableReason: string | null;
  } | null;
  items: CartItem[];
  pricing: PricingBreakdown;
  eta: EtaBreakdown | null;
  totalUnits: number;
}

export interface OrderPreviewResponse {
  confirmationId: string;
  expiresAt: string;
  ttlSeconds: number;
  cartVersion: number;
  restaurant: {
    id: string;
    name: string;
    cuisine: string;
    city: string;
  };
  deliveryAddress: {
    id: string | null;
    label: string;
    line1: string;
    line2: string | null;
    city: string;
    pincode: string | null;
  };
  items: Array<{
    dishId: string;
    name: string;
    vegType: VegType;
    jainFriendly: boolean;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  pricing: PricingBreakdown;
  eta: EtaBreakdown;
  budgetCheck: {
    budgetLimit: number | null;
    withinBudget: boolean;
    message: string | null;
  };
  highValueRequiresExtraConfirm: boolean;
}

export interface OrderStatusHistoryItem {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  note: string | null;
  changedBy: string;
  timestamp: string;
}

export interface OrderResponse {
  id: string;
  status: OrderStatus;
  restaurant: {
    id: string;
    name: string;
    cuisine: string;
    city: string;
  };
  deliveryAddress: {
    label?: string;
    line1?: string;
    line2?: string | null;
    city?: string;
    pincode?: string | null;
  };
  items: Array<{
    dishId: string;
    name: string;
    vegType: VegType;
    jainFriendly: boolean;
    unitPrice: number;
    prepMinutes: number;
    quantity: number;
    lineTotal: number;
  }>;
  pricing: PricingBreakdown;
  eta: EtaBreakdown;
  cancelReason: string | null;
  cancelledAt: string | null;
  deliveredAt: string | null;
  placedAt: string;
  updatedAt: string;
  statusHistory: OrderStatusHistoryItem[];
}

export interface ToolExecutionTrace {
  toolCallId: string;
  toolName: string;
  inputSummary: Record<string, unknown>;
  status: "success" | "error" | "blocked";
  resultSummary: string;
  durationMs: number;
  isError: boolean;
}

export interface GenieState {
  currentIntent: string | null;
  activeRestaurantId: string | null;
  activeRestaurantName: string | null;
  selectedDishIds: string[];
  lastSuggestedDishes?: Array<{
    id: string;
    name: string;
    restaurantId: string;
    restaurantName: string;
    price: number;
  }>;
  lastAddedDishId: string | null;
  lastAddedDishName: string | null;
  budgetConstraint: number | null;
  maxEtaMinutes: number | null;
  spicePreference: "mild" | "medium" | "spicy" | "any" | null;
  dietOverride: DietType | null;
  extraAllergens: string[];
  pendingClarification: string | null;
  pendingConfirmationId: string | null;
  pendingOrderTotal: number | null;
  pendingHighValueConfirm: boolean;
  highValueConfirmPrompted: boolean;
  lastOrderId: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  state: GenieState;
  createdAt: string;
  updatedAt: string;
  _count?: { messages: number };
}

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  toolCalls: ToolExecutionTrace[] | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface ConversationDetail {
  id: string;
  title: string;
  state: GenieState;
  messages: ConversationMessage[];
  createdAt: string;
  updatedAt: string;
}

export type GenieStreamEvent =
  | { type: "status"; label: string }
  | { type: "text-delta"; delta: string }
  | { type: "tool-trace"; trace: ToolExecutionTrace }
  | { type: "state"; state: GenieState }
  | {
      type: "done";
      text: string;
      toolTraces: ToolExecutionTrace[];
      discoveredTools: string[];
      state: GenieState;
      usage: {
        inputTokens: number | null;
        outputTokens: number | null;
        totalTokens: number | null;
      };
      latencyMs: number;
    }
  | { type: "error"; message: string };

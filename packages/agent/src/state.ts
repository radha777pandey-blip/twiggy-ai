import { z } from "zod";
import {
  DietTypeSchema,
  type DietType,
} from "@twiggy/shared";

/**
 * Rich structured multi-turn state persisted in PostgreSQL `AgentConversation.state`.
 * Tracks intent, active restaurant/dishes, constraints, clarification, and the
 * trusted two-stage confirmation gate (normal + high-value > ₹2000).
 */
export const SuggestedDishSchema = z.object({
  id: z.string(),
  name: z.string(),
  restaurantId: z.string(),
  restaurantName: z.string(),
  price: z.number().int().nonnegative(),
});

export type SuggestedDish = z.infer<typeof SuggestedDishSchema>;

export const GenieStateSchema = z.object({
  currentIntent: z.string().nullable().default(null),
  activeRestaurantId: z.string().nullable().default(null),
  activeRestaurantName: z.string().nullable().default(null),
  selectedDishIds: z.array(z.string()).default([]),
  lastSuggestedDishes: z.array(SuggestedDishSchema).default([]),
  lastAddedDishId: z.string().nullable().default(null),
  lastAddedDishName: z.string().nullable().default(null),
  budgetConstraint: z.number().int().positive().nullable().default(null),
  maxEtaMinutes: z.number().int().positive().nullable().default(null),
  spicePreference: z.enum(["mild", "medium", "spicy", "any"]).nullable().default(null),
  dietOverride: DietTypeSchema.nullable().default(null),
  extraAllergens: z.array(z.string()).default([]),
  dietaryRestrictions: z
    .object({
      diet: DietTypeSchema,
      allergens: z.array(z.string()),
    })
    .nullable()
    .default(null),
  pendingClarification: z.string().nullable().default(null),
  pendingConfirmationId: z.string().nullable().default(null),
  pendingOrderTotal: z.number().int().nonnegative().nullable().default(null),
  pendingHighValueConfirm: z.boolean().default(false),
  highValueConfirmPrompted: z.boolean().default(false),
  lastOrderId: z.string().nullable().default(null),
});

export type GenieState = z.infer<typeof GenieStateSchema>;

export function createInitialGenieState(profile?: {
  diet: DietType;
  allergens: string[];
  defaultBudget?: number | null;
}): GenieState {
  return GenieStateSchema.parse({
    dietaryRestrictions: profile
      ? { diet: profile.diet, allergens: [...profile.allergens] }
      : null,
    budgetConstraint: profile?.defaultBudget ?? null,
  });
}

export function parseGenieState(raw: unknown): GenieState {
  const res = GenieStateSchema.safeParse(raw ?? {});
  return res.success ? res.data : GenieStateSchema.parse({});
}

/**
 * Deterministic check for EXPLICIT order confirmation from the user message.
 * Designed conservatively to prevent false positives on ordering requests
 * ("order biryani", "add it", "search veg food") or negations ("no, don't order").
 *
 * Also supports Hinglish confirmations ("haan place karo", "haan order kar do").
 */
const NEGATION_PATTERN =
  /\b(no|nope|nah|don'?t|do\s+not|stop|wait|cancel|never|not\s+yet|mat|nahi|ruk)\b/i;

const EXPLICIT_CONFIRM_PATTERNS: RegExp[] = [
  /^\s*(yes|yep|yeah|yup|confirmed?|proceed|go\s+ahead|haan|ha\s*ji)[\s!.,]*$/i,
  /\b(yes|yeah|yup|haan)\b.*\b(place|confirm|order|proceed|go\s+ahead|kar\s*do|karo)\b/i,
  /\b(place\s+(my|the)\s+order|confirm\s+(my|the)?\s*order|go\s+ahead\s+and\s+(place|order))\b/i,
  /\b(i\s+confirm|confirmed|confirm\s+high[\s-]?value|approve\s+order)\b/i,
  /\border\s+kar\s*(do|de|dijiye)\b/i,
];

export function hasExplicitOrderConfirmation(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  if (NEGATION_PATTERN.test(trimmed)) return false;
  return EXPLICIT_CONFIRM_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * Lightweight structured constraint extractor complementing the LLM.
 * Keeps `GenieState.budgetConstraint`, `maxEtaMinutes`, and `spicePreference`
 * up to date across follow-ups like "Actually my budget is ₹250".
 */
export function extractTurnConstraints(message: string): {
  budget?: number;
  maxEta?: number;
  spice?: "mild" | "medium" | "spicy";
  dietTighten?: DietType;
  extraAllergens?: string[];
} {
  const out: {
    budget?: number;
    maxEta?: number;
    spice?: "mild" | "medium" | "spicy";
    dietTighten?: DietType;
    extraAllergens?: string[];
  } = {};

  const budgetMatch =
    /(?:under|below|budget(?:\s+is)?|within|max(?:imum)?|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i.exec(
      message
    ) ??
    /(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\s*min(?:ute)?s?\b|\s*m\b)\s*(?:ke\s+andar|max|budget)/i.exec(
      message
    );
  if (budgetMatch) {
    const val = Number(budgetMatch[1]);
    if (Number.isInteger(val) && val >= 50 && val <= 100000) {
      out.budget = val;
    }
  }

  const etaMatch =
    /(?:in|within|under|arriving\s+in)\s*(\d{1,3})\s*(?:min(?:ute)?s?|m\b)/i.exec(
      message
    ) ?? /(\d{1,3})\s*(?:min(?:ute)?s?)\s*(?:ke\s+andar|mein|or\s+less)/i.exec(
      message
    );
  if (etaMatch) {
    const val = Number(etaMatch[1]);
    if (Number.isInteger(val) && val >= 5 && val <= 180) {
      out.maxEta = val;
    }
  }

  if (/\b(less\s+spicy|not\s+spicy|mild|kam\s+tikha|no\s+spice)\b/i.test(message)) {
    out.spice = "mild";
  } else if (/\b(medium\s+spicy|moderate)\b/i.test(message)) {
    out.spice = "medium";
  } else if (/\b(spicy|teekha|tikha|hot|masaledar|fiery)\b/i.test(message)) {
    out.spice = "spicy";
  }

  // Tightening-only diet mentions (never silently loosen account restrictions)
  if (/\bjain\b/i.test(message)) {
    out.dietTighten = "jain";
  } else if (/\b(vegetarian|pure\s+veg|\bveg\b)\b/i.test(message) && !/\bnon[\s-]?veg\b/i.test(message)) {
    out.dietTighten = "veg";
  }

  const allergenMatch = /\b(?:no|without|allergic\s+to|avoid)\s+(peanuts?|groundnuts?|dairy|milk|gluten|soy|soya|eggs?|shellfish|prawns?|tree\s*nuts?|nuts)\b/gi;
  const foundAllergens = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = allergenMatch.exec(message)) !== null) {
    if (m[1]) foundAllergens.add(m[1].toLowerCase().trim());
  }
  if (foundAllergens.size > 0) {
    out.extraAllergens = [...foundAllergens];
  }

  return out;
}

/**
 * Real execution trace entry emitted per MCP tool invocation (never fabricated).
 */
export interface ToolExecutionTrace {
  toolCallId: string;
  toolName: string;
  inputSummary: Record<string, unknown>;
  status: "success" | "error" | "blocked";
  resultSummary: string;
  durationMs: number;
  isError: boolean;
}

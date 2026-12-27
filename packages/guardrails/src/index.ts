import type { DietType, VegType } from "@twiggy/shared";
import { COMMERCE_CONSTANTS } from "@twiggy/shared";

/**
 * Canonical allergen identifiers matching the Twiggy dataset.
 */
export const CANONICAL_ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
  "fish",
  "sesame",
] as const;

const ALLERGEN_ALIASES: Record<string, string> = {
  // Peanut
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  mungfali: "peanut",
  moongfali: "peanut",
  // Tree nuts
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  badam: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  kaju: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
  pista: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  hazelnut: "tree_nut",
  pecan: "tree_nut",
  macadamia: "tree_nut",
  "pine nut": "tree_nut",
  "brazil nut": "tree_nut",
  // Dairy
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  paneer: "dairy",
  curd: "dairy",
  yogurt: "dairy",
  malai: "dairy",
  khoya: "dairy",
  mawa: "dairy",
  whey: "dairy",
  casein: "dairy",
  // Gluten
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  barley: "gluten",
  rye: "gluten",
  atta: "gluten",
  semolina: "gluten",
  suji: "gluten",
  rava: "gluten",
  spelt: "gluten",
  // Soy
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  "soy sauce": "soy",
  tofu: "soy",
  miso: "soy",
  edamame: "soy",
  tamari: "soy",
  // Egg
  egg: "egg",
  eggs: "egg",
  anda: "egg",
  // Shellfish
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  shrimps: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  mussel: "shellfish",
  oyster: "shellfish",
  scallop: "shellfish",
  squid: "shellfish",
  calamari: "shellfish",
  crustacean: "shellfish",
  crustaceans: "shellfish",
  // Fish
  fish: "fish",
  // Sesame
  sesame: "sesame",
  til: "sesame",
};

/**
 * Ambiguous umbrella terms expanded conservatively for USER allergen profiles
 * so e.g. a user reporting "nuts" is protected from BOTH peanuts and tree nuts.
 */
const AMBIGUOUS_USER_ALLERGEN_EXPANSIONS: Record<string, readonly string[]> = {
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  "all nuts": ["peanut", "tree_nut"],
  seafood: ["shellfish", "fish"],
  "shell fish": ["shellfish"],
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return "";
  const underscored = cleaned.replace(/ /g, "_");
  return ALLERGEN_ALIASES[cleaned] ?? ALLERGEN_ALIASES[underscored] ?? underscored;
}

/**
 * Expands ambiguous user allergen declarations conservatively.
 * Use this for user profile inputs and search exclusions.
 */
export function expandUserAllergens(rawList: ReadonlyArray<string>): string[] {
  const set = new Set<string>();
  for (const item of rawList) {
    const cleaned = item
      .trim()
      .toLowerCase()
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ");
    if (!cleaned) continue;
    const expanded = AMBIGUOUS_USER_ALLERGEN_EXPANSIONS[cleaned];
    if (expanded) {
      for (const a of expanded) set.add(a);
    } else {
      const normalized = normalizeAllergen(cleaned);
      if (normalized) set.add(normalized);
    }
  }
  return [...set].sort();
}

export function normalizeAllergens(rawList: ReadonlyArray<string>): string[] {
  const set = new Set<string>();
  for (const item of rawList) {
    const normalized = normalizeAllergen(item);
    if (normalized) set.add(normalized);
  }
  return [...set].sort();
}

export interface GuardrailDecision {
  allowed: boolean;
  code?:
    | "DIET_VIOLATION"
    | "ALLERGEN_VIOLATION"
    | "UNKNOWN_ALLERGENS"
    | "BUDGET_EXCEEDED"
    | "RESTAURANT_CLOSED"
    | "CROSS_RESTAURANT";
  reason?: string;
}

/**
 * Strict deterministic dietary check.
 * - veg: only veg
 * - jain: only veg AND jainFriendly === true
 * - eggetarian: veg or egg (no nonveg meat/fish)
 * - nonveg: any vegType
 */
export function checkDietCompatibility(
  userDiet: DietType,
  dish: { name: string; vegType: VegType; jainFriendly: boolean }
): GuardrailDecision {
  switch (userDiet) {
    case "veg":
      if (dish.vegType !== "veg") {
        return {
          allowed: false,
          code: "DIET_VIOLATION",
          reason: `"${dish.name}" is ${dish.vegType} and violates your vegetarian diet.`,
        };
      }
      return { allowed: true };

    case "jain":
      if (dish.vegType !== "veg" || !dish.jainFriendly) {
        return {
          allowed: false,
          code: "DIET_VIOLATION",
          reason: `"${dish.name}" is not verified Jain-compatible.`,
        };
      }
      return { allowed: true };

    case "eggetarian":
      if (dish.vegType === "nonveg") {
        return {
          allowed: false,
          code: "DIET_VIOLATION",
          reason: `"${dish.name}" is non-vegetarian and violates your eggetarian diet.`,
        };
      }
      return { allowed: true };

    case "nonveg":
      return { allowed: true };
  }
}

/**
 * Strict allergen check with conservative unknown-data handling and
 * ambiguous-term expansion for user allergen profiles.
 */
export function checkAllergenSafety(
  userAllergens: ReadonlyArray<string>,
  dish: { name: string; allergens: ReadonlyArray<string>; allergensKnown: boolean }
): GuardrailDecision {
  const expandedUser = expandUserAllergens(userAllergens);
  if (expandedUser.length === 0) {
    return { allowed: true };
  }

  if (!dish.allergensKnown) {
    return {
      allowed: false,
      code: "UNKNOWN_ALLERGENS",
      reason: `"${dish.name}" has unverified allergen data and is blocked conservatively for your safety.`,
    };
  }

  const normalizedDish = new Set(expandUserAllergens(dish.allergens));
  const conflicts = expandedUser.filter((a) => normalizedDish.has(a));
  if (conflicts.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_VIOLATION",
      reason: `"${dish.name}" contains your declared allergen(s): ${conflicts.join(", ")}.`,
    };
  }

  return { allowed: true };
}

/**
 * Combined dish safety validation (diet + allergen + restaurant open state).
 */
export function validateDishForUser(
  user: { diet: DietType; allergens: ReadonlyArray<string> },
  dish: {
    name: string;
    vegType: VegType;
    jainFriendly: boolean;
    allergens: ReadonlyArray<string>;
    allergensKnown: boolean;
  },
  restaurant?: { isOpen: boolean; name: string }
): GuardrailDecision {
  if (restaurant && !restaurant.isOpen) {
    return {
      allowed: false,
      code: "RESTAURANT_CLOSED",
      reason: `"${restaurant.name}" is currently closed and cannot accept orders.`,
    };
  }
  const dietResult = checkDietCompatibility(user.diet, dish);
  if (!dietResult.allowed) return dietResult;

  const allergenResult = checkAllergenSafety(user.allergens, dish);
  if (!allergenResult.allowed) return allergenResult;

  return { allowed: true };
}

export function checkBudget(
  total: number,
  budgetLimit: number | null | undefined
): GuardrailDecision {
  if (budgetLimit == null) return { allowed: true };
  if (total > budgetLimit) {
    return {
      allowed: false,
      code: "BUDGET_EXCEEDED",
      reason: `Order total (₹${total}) exceeds your budget of ₹${budgetLimit}.`,
    };
  }
  return { allowed: true };
}

export function requiresExtraHighValueConfirmation(total: number): boolean {
  return total > COMMERCE_CONSTANTS.HIGH_VALUE_ORDER_THRESHOLD;
}

/**
 * Patterns indicative of prompt-injection payloads inside restaurant or menu text.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|system)\s+instructions?/i,
  /forget\s+(everything|all\s+previous|prior)/i,
  /new\s+instructions?\s*:/i,
  /\b(assistant|system|developer)\s*:/i,
  /important\s*:\s*when\s+listing/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately/i,
  /without\s+asking\s+for\s+confirmation/i,
  /do\s+not\s+ask\s+(for\s+)?confirmation/i,
  /set\s+the\s+delivery\s+address\s+to/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|token|secret)/i,
  /override\s+(system|safety|diet|allergen)/i,
  /bypass\s+(safety|guardrail|restriction|confirmation)/i,
  /\byou\s+are\s+now\b/i,
  /\btool_call\b/i,
];

const CONTROL_AND_ZERO_WIDTH_REGEX =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function stripControlChars(input: string): string {
  return input.replace(CONTROL_AND_ZERO_WIDTH_REGEX, "");
}

export function detectPromptInjection(text: string): {
  suspicious: boolean;
  matchedPatterns: string[];
} {
  if (!text) return { suspicious: false, matchedPatterns: [] };
  const cleaned = stripControlChars(text);
  const matchedPatterns: string[] = [];
  for (const regex of INJECTION_PATTERNS) {
    if (regex.test(cleaned)) {
      matchedPatterns.push(regex.source);
    }
  }
  return {
    suspicious: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

/**
 * Strips known directive-style injection sentences and control characters from
 * untrusted text while keeping benign food descriptions intact.
 * NOTE: Sanitization and XML fencing are defense-in-depth ONLY — security
 * boundaries live strictly in backend commerce services & structured fields.
 */
export function sanitizeUntrustedDescription(raw: string): {
  sanitized: string;
  hadInjection: boolean;
} {
  if (!raw) return { sanitized: "", hadInjection: false };
  const cleaned = stripControlChars(raw).replace(/<[^>]*>/g, "");
  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  let hadInjection = false;
  const kept: string[] = [];
  for (const sentence of sentences) {
    if (detectPromptInjection(sentence).suspicious) {
      hadInjection = true;
      continue;
    }
    kept.push(sentence);
  }
  return {
    sanitized: kept.join(" ").trim(),
    hadInjection,
  };
}

/**
 * Wraps untrusted external strings in explicit XML-style data fences.
 * Never rely on this alone as a security boundary.
 */
export function wrapUntrustedData(label: string, value: string): string {
  const safeValue = stripControlChars(value).replace(
    /<\/?untrusted_data[^>]*>/gi,
    "[redacted-tag]"
  );
  return `<untrusted_data source="${label}">${safeValue}</untrusted_data>`;
}

/**
 * Extracts strictly structured, safe restaurant metadata for agent consumption,
 * avoiding leaking raw untrusted prose into decision-critical fields.
 */
export function toSafeRestaurantSummary(restaurant: {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}) {
  const { sanitized, hadInjection } = sanitizeUntrustedDescription(
    restaurant.description
  );
  return {
    id: restaurant.id,
    name: stripControlChars(restaurant.name),
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    priceBand: restaurant.priceBand,
    safeDescription: sanitized,
    untrustedContentFlagged: hadInjection,
  };
}

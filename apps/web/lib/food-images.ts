/**
 * Deterministic cuisine-matched food photography mapping.
 *
 * Uses original AI-generated editorial cuisine images stored locally under
 * /public/images/cuisines/*.webp — zero external hotlink failures, zero
 * third-party watermarks, and fast Vercel CDN delivery via Next.js <Image>.
 *
 * NOTE: Images represent the restaurant's cuisine category (illustrative),
 * never claimed as exact photographs of individual dataset dishes.
 */

export interface CuisineImageSpec {
  src: string;
  alt: string;
  blurColor: string;
}

const CUISINE_IMAGE_SETS: Record<string, CuisineImageSpec[]> = {
  "south indian": [
    {
      src: "/images/cuisines/south-indian-1.webp",
      alt: "Illustrative South Indian food photo featuring crispy masala dosa with chutneys and sambar",
      blurColor: "#EFE2CE",
    },
  ],
  "north indian": [
    {
      src: "/images/cuisines/north-indian-1.webp",
      alt: "Illustrative North Indian food photo featuring creamy paneer butter masala with garlic naan",
      blurColor: "#E8CBB3",
    },
  ],
  biryani: [
    {
      src: "/images/cuisines/biryani-1.webp",
      alt: "Illustrative biryani photo featuring saffron dum biryani served in a clay handi with raita",
      blurColor: "#E5C69D",
    },
  ],
  chinese: [
    {
      src: "/images/cuisines/chinese-1.webp",
      alt: "Illustrative Indo-Chinese food photo featuring wok-tossed hakka noodles with vegetables",
      blurColor: "#D8C6B4",
    },
  ],
  "street food": [
    {
      src: "/images/cuisines/street-food-1.webp",
      alt: "Illustrative Indian street food photo featuring buttery Mumbai pav bhaji with toasted buns",
      blurColor: "#ECC8B0",
    },
  ],
  healthy: [
    {
      src: "/images/cuisines/healthy-1.webp",
      alt: "Illustrative healthy meal photo featuring a fresh lentil and vegetable salad bowl",
      blurColor: "#DCE5CF",
    },
  ],
  desserts: [
    {
      src: "/images/cuisines/desserts-1.webp",
      alt: "Illustrative Indian desserts photo featuring saffron rasmalai and warm gulab jamun with pistachios",
      blurColor: "#F2E2CE",
    },
    {
      src: "/images/cuisines/desserts-2.webp",
      alt: "Illustrative Indian desserts photo featuring golden gulab jamun garnished with pistachios",
      blurColor: "#D99F72",
    },
  ],
  seafood: [
    {
      src: "/images/cuisines/seafood-1.webp",
      alt: "Illustrative coastal seafood photo featuring fish curry in a terracotta bowl with steamed rice",
      blurColor: "#4A3A31",
    },
  ],
};

const FALLBACK_SPEC: CuisineImageSpec = {
  src: "/images/cuisines/north-indian-1.webp",
  alt: "Illustrative freshly prepared Indian meal",
  blurColor: "#EFE2CE",
};

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function normalizeCuisineKey(cuisine: string): string {
  const c = cuisine.toLowerCase().trim();
  if (c.includes("south")) return "south indian";
  if (c.includes("north")) return "north indian";
  if (c.includes("biryani")) return "biryani";
  if (c.includes("chinese") || c.includes("asian") || c.includes("wok")) return "chinese";
  if (c.includes("street") || c.includes("chaat")) return "street food";
  if (c.includes("health") || c.includes("salad")) return "healthy";
  if (c.includes("dessert") || c.includes("sweet") || c.includes("bakery")) return "desserts";
  if (c.includes("sea") || c.includes("fish") || c.includes("coastal")) return "seafood";
  return "";
}

/**
 * Picks a deterministic cuisine-appropriate image for a restaurant (or card index
 * tie-breaker so adjacent cards in a grid alternate variants whenever possible).
 */
export function getCuisineImage(
  cuisine: string,
  restaurantId: string,
  gridIndex?: number
): CuisineImageSpec {
  const key = normalizeCuisineKey(cuisine);
  const pool = CUISINE_IMAGE_SETS[key];
  if (!pool || pool.length === 0) return FALLBACK_SPEC;
  const idx =
    gridIndex !== undefined
      ? (stableHash(restaurantId) + gridIndex) % pool.length
      : stableHash(restaurantId) % pool.length;
  return pool[idx]!;
}

/** Tiny inline SVG blurDataURL colored cleanly per cuisine to eliminate layout shift & flash. */
export function makeBlurDataUrl(hexColor: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="10"><rect width="16" height="10" fill="${hexColor}"/></svg>`;
  return `data:image/svg+xml;base64,${
    typeof Buffer !== "undefined"
      ? Buffer.from(svg).toString("base64")
      : btoa(svg)
  }`;
}

import { RESTAURANT_IMAGE_MANIFEST } from "./restaurant-image-manifest";

/**
 * Deterministic restaurant & cuisine food photography mapping.
 *
 * Priority 1: Exact restaurant ID lookup in RESTAURANT_IMAGE_MANIFEST
 *   (all 20 Bengaluru restaurants have 100% unique SHA-256 verified 800x500 WebP photos
 *    under /public/images/restaurants/<id>.webp).
 * Priority 2: Diverse multi-image cuisine pool for all other cities (Mumbai, Delhi,
 *   Hyderabad, Pune, Chennai) using all verified local WebP assets so adjacent cards
 *   alternate distinct photographs matching their cuisine.
 *
 * NOTE: Images represent each restaurant's cuisine category (illustrative),
 * never claimed as exact photographs of individual dataset dishes.
 */

export interface CuisineImageSpec {
  src: string;
  alt: string;
  blurColor: string;
}

const CUISINE_IMAGE_SETS: Record<string, CuisineImageSpec[]> = {
  "south indian": [
    { src: "/images/restaurants/R001.webp", alt: "Illustrative South Indian food photo featuring crispy masala dosa", blurColor: "#EFE2CE" },
    { src: "/images/restaurants/R085.webp", alt: "Illustrative South Indian food photo featuring idli, dosa, vada, and uttapam", blurColor: "#F2E5CF" },
  ],
  "north indian": [
    { src: "/images/restaurants/R073.webp", alt: "Illustrative North Indian food photo featuring creamy paneer butter masala with garlic naan", blurColor: "#E8CBB3" },
    { src: "/images/restaurants/R049.webp", alt: "Illustrative North Indian food photo featuring grilled paneer tikka", blurColor: "#E0B99C" },
    { src: "/images/restaurants/R097.webp", alt: "Illustrative North Indian food photo featuring spiced chana masala", blurColor: "#DFB88C" },
    { src: "/images/restaurants/R025.webp", alt: "Illustrative North Indian food photo featuring rajma chawal", blurColor: "#D8BEAC" },
    { src: "/images/restaurants/R043.webp", alt: "Illustrative North Indian food photo featuring a Punjabi vegetarian thali", blurColor: "#D6C8BD" },
  ],
  biryani: [
    { src: "/images/cuisines/biryani-1.webp", alt: "Illustrative biryani photo featuring saffron dum biryani served in a clay handi with raita", blurColor: "#E5C69D" },
  ],
  chinese: [
    { src: "/images/restaurants/R019.webp", alt: "Illustrative Indo-Chinese food photo featuring wok-tossed hakka noodles", blurColor: "#D8C6B4" },
    { src: "/images/restaurants/R115.webp", alt: "Illustrative Indo-Chinese food photo featuring vegetable fried rice", blurColor: "#DCDAD1" },
    { src: "/images/restaurants/R067.webp", alt: "Illustrative Indo-Chinese food photo featuring pan-seared dumplings", blurColor: "#D7C3AD" },
    { src: "/images/restaurants/R091.webp", alt: "Illustrative Indo-Chinese food photo featuring crispy gobi manchurian", blurColor: "#C89572" },
  ],
  "street food": [
    { src: "/images/restaurants/R109.webp", alt: "Illustrative Indian street food photo featuring buttery Mumbai pav bhaji", blurColor: "#ECC8B0" },
    { src: "/images/restaurants/R061.webp", alt: "Illustrative Indian street food photo featuring golden crispy samosas", blurColor: "#CFA679" },
    { src: "/images/restaurants/R037.webp", alt: "Illustrative Indian street food photo featuring pani puri with chutneys", blurColor: "#DFB98C" },
    { src: "/images/restaurants/R013.webp", alt: "Illustrative Indian street food photo featuring dahi puri chaat", blurColor: "#E0D1B8" },
  ],
  healthy: [
    { src: "/images/cuisines/healthy-1.webp", alt: "Illustrative healthy meal photo featuring a fresh lentil and vegetable salad bowl", blurColor: "#DCE5CF" },
  ],
  desserts: [
    { src: "/images/restaurants/R031.webp", alt: "Illustrative Indian desserts photo featuring saffron rasmalai and gulab jamun", blurColor: "#F2E2CE" },
    { src: "/images/restaurants/R055.webp", alt: "Illustrative Indian desserts photo featuring golden gulab jamun", blurColor: "#D99F72" },
    { src: "/images/restaurants/R079.webp", alt: "Illustrative Indian desserts photo featuring gulab jamun in syrup", blurColor: "#DFAC84" },
    { src: "/images/restaurants/R007.webp", alt: "Illustrative desserts photo featuring chocolate and sponge cake slices", blurColor: "#C8B8A8" },
    { src: "/images/restaurants/R103.webp", alt: "Illustrative Indian desserts photo featuring kaju katli", blurColor: "#9E9B95" },
  ],
  seafood: [
    { src: "/images/cuisines/seafood-1.webp", alt: "Illustrative coastal seafood photo featuring fish curry in a terracotta bowl with steamed rice", blurColor: "#4A3A31" },
  ],
};

const FALLBACK_SPEC: CuisineImageSpec = {
  src: "/images/restaurants/R073.webp",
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

export function getCuisineImage(
  cuisine: string,
  restaurantId: string,
  gridIndex?: number
): CuisineImageSpec {
  const exact = RESTAURANT_IMAGE_MANIFEST[restaurantId];
  if (exact) {
    return {
      src: exact.src,
      alt: exact.alt,
      blurColor: exact.blurColor,
    };
  }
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

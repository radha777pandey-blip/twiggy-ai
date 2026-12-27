import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  normalizeCity,
  RawDishSchema,
  RawIntentSchema,
  RawRestaurantSchema,
  type RawIntent,
  type RawRestaurant,
} from "@twiggy/shared";
import { normalizeAllergens } from "@twiggy/guardrails";

export interface NormalizedRestaurant extends Omit<RawRestaurant, "open_hours" | "is_open" | "price_band"> {
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface NormalizedDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergensKnown: boolean;
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface LoadedDataset {
  restaurants: NormalizedRestaurant[];
  dishes: NormalizedDish[];
  intents: RawIntent[];
  warnings: string[];
}

export function resolveDefaultDatasetDir(cwd = process.cwd()): string {
  return path.join(cwd, "data", "twiggy_genie_v1", "twiggy_genie_v1");
}

/**
 * Validates and normalizes the official Twiggy Genie v1 JSON dataset files.
 * Safe against missing/malformed records: collects warnings and flags missing
 * allergen arrays with allergensKnown=false for conservative safety filtering.
 */
export async function loadAndValidateDataset(
  datasetDir = resolveDefaultDatasetDir()
): Promise<LoadedDataset> {
  const warnings: string[] = [];

  const [restaurantsRaw, dishesRaw, intentsRaw] = await Promise.all([
    readFile(path.join(datasetDir, "restaurants.json"), "utf8"),
    readFile(path.join(datasetDir, "dishes.json"), "utf8"),
    readFile(path.join(datasetDir, "intents.json"), "utf8"),
  ]);

  const parsedRestaurantsJson = z.array(z.unknown()).parse(JSON.parse(restaurantsRaw));
  const restaurants: NormalizedRestaurant[] = [];
  const restaurantIds = new Set<string>();

  for (let i = 0; i < parsedRestaurantsJson.length; i++) {
    const res = RawRestaurantSchema.safeParse(parsedRestaurantsJson[i]);
    if (!res.success) {
      warnings.push(`Skipped invalid restaurant at index ${i}: ${res.error.message}`);
      continue;
    }
    const r = res.data;
    if (restaurantIds.has(r.id)) {
      warnings.push(`Skipped duplicate restaurant id ${r.id}`);
      continue;
    }
    restaurantIds.add(r.id);
    restaurants.push({
      id: r.id,
      name: r.name,
      city: normalizeCity(r.city),
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    });
  }

  const parsedDishesJson = z.array(z.unknown()).parse(JSON.parse(dishesRaw));
  const dishes: NormalizedDish[] = [];
  const dishIds = new Set<string>();

  for (let i = 0; i < parsedDishesJson.length; i++) {
    const res = RawDishSchema.safeParse(parsedDishesJson[i]);
    if (!res.success) {
      warnings.push(`Skipped invalid dish at index ${i}: ${res.error.message}`);
      continue;
    }
    const d = res.data;
    if (dishIds.has(d.id)) {
      warnings.push(`Skipped duplicate dish id ${d.id}`);
      continue;
    }
    if (!restaurantIds.has(d.restaurant_id)) {
      warnings.push(`Skipped dish ${d.id}: missing restaurant ${d.restaurant_id}`);
      continue;
    }
    if (d.jain_friendly && d.veg_type !== "veg") {
      warnings.push(`Dish ${d.id} flagged jain_friendly but veg_type=${d.veg_type}; forcing jainFriendly=false`);
    }
    dishIds.add(d.id);
    const allergensKnown = Array.isArray(d.allergens);
    if (!allergensKnown) {
      warnings.push(`Dish ${d.id} has missing allergen data; marking allergensKnown=false`);
    }
    dishes.push({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.veg_type === "veg" ? d.jain_friendly : false,
      spiceLevel: d.spice_level,
      allergens: allergensKnown ? normalizeAllergens(d.allergens!) : [],
      allergensKnown,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    });
  }

  const parsedIntentsJson = z.array(z.unknown()).parse(JSON.parse(intentsRaw));
  const intents: RawIntent[] = [];
  for (let i = 0; i < parsedIntentsJson.length; i++) {
    const res = RawIntentSchema.safeParse(parsedIntentsJson[i]);
    if (!res.success) {
      warnings.push(`Skipped invalid intent at index ${i}: ${res.error.message}`);
      continue;
    }
    intents.push({
      ...res.data,
      profile: {
        ...res.data.profile,
        city: normalizeCity(res.data.profile.city),
        allergens: normalizeAllergens(res.data.profile.allergens),
      },
    });
  }

  return { restaurants, dishes, intents, warnings };
}

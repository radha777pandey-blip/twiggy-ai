import { withTransientDbRetry, type PrismaClient, type Prisma } from "@twiggy/database";
import {
  calculateTravelMinutes,
  DietTypeSchema,
  evaluateRestaurantAvailability,
  getDefaultCoordinatesForCity,
  haversineDistanceKm,
  normalizeCity,
  type DietType,
  type GeoPoint,
} from "@twiggy/shared";
import {
  checkAllergenSafety,
  checkDietCompatibility,
  expandUserAllergens,
  toSafeRestaurantSummary,
} from "@twiggy/guardrails";
import { z } from "zod";
import { NotFoundError } from "../errors.js";

export const SearchRestaurantsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).optional(),
  cuisine: z.string().trim().max(80).optional(),
  diet: DietTypeSchema.optional(),
  vegetarian: z.coerce.boolean().optional(),
  jain: z.coerce.boolean().optional(),
  allergens: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => {
      if (!v) return [];
      const arr = Array.isArray(v) ? v : v.split(",");
      return arr.map((s) => s.trim()).filter(Boolean);
    }),
  maxPrice: z.coerce.number().int().positive().max(100000).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  minSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxEta: z.coerce.number().int().positive().max(240).optional(),
  openOnly: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type SearchRestaurantsQuery = z.infer<typeof SearchRestaurantsQuerySchema>;

export interface UserLocationContext {
  location: GeoPoint;
  diet?: DietType;
  allergens?: string[];
}

export class RestaurantService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: () => Date = () => new Date(),
    private readonly enforceOpenHours: boolean = true
  ) {}

  async resolveUserContext(
    userId?: string,
    overrideCity?: string
  ): Promise<UserLocationContext> {
    if (userId) {
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId },
        include: { defaultAddress: true },
      });
      if (profile) {
        const location = profile.defaultAddress
          ? { lat: profile.defaultAddress.lat, lng: profile.defaultAddress.lng }
          : getDefaultCoordinatesForCity(overrideCity ?? profile.city);
        return {
          location,
          diet: profile.diet,
          allergens: profile.allergens,
        };
      }
    }
    return {
      location: getDefaultCoordinatesForCity(overrideCity ?? "Bengaluru"),
    };
  }

  private resolveEffectiveDiet(
    query: SearchRestaurantsQuery,
    userDiet?: DietType
  ): DietType | undefined {
    if (query.jain) return "jain";
    if (query.diet) return query.diet;
    if (query.vegetarian) return "veg";
    return userDiet;
  }

  async searchRestaurants(
    rawQuery: SearchRestaurantsQuery,
    userId?: string
  ) {
    const query = SearchRestaurantsQuerySchema.parse(rawQuery);
    const now = this.clock();
    const userCtx = await this.resolveUserContext(userId, query.city);
    const effectiveDiet = this.resolveEffectiveDiet(query, userCtx.diet);
    const excludedAllergens = expandUserAllergens([
      ...(userCtx.allergens ?? []),
      ...(query.allergens ?? []),
    ]);

    const where: Prisma.RestaurantWhereInput = {};
    if (query.city) {
      where.city = { equals: normalizeCity(query.city), mode: "insensitive" };
    }
    if (query.cuisine) {
      where.cuisine = { contains: query.cuisine, mode: "insensitive" };
    }
    if (query.minRating != null) {
      where.rating = { gte: query.minRating };
    }
    if (query.openOnly) {
      where.isOpen = true;
    }
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: "insensitive" } },
        { cuisine: { contains: query.q, mode: "insensitive" } },
        { dishes: { some: { name: { contains: query.q, mode: "insensitive" } } } },
      ];
    }

    const candidates = await withTransientDbRetry(() =>
      this.prisma.restaurant.findMany({
        where,
        include: {
          dishes: {
            include: { allergens: true },
          },
        },
        orderBy: { rating: "desc" },
      })
    );

    const results = [];
    for (const r of candidates) {
      const availability = evaluateRestaurantAvailability(r, now, {
        enforceSchedule: this.enforceOpenHours,
      });
      if (query.openOnly && !availability.available) continue;

      const distanceKm = haversineDistanceKm(
        { lat: r.lat, lng: r.lng },
        userCtx.location
      );
      const travelMinutes = calculateTravelMinutes(distanceKm);

      const safeDishes = r.dishes.filter((d) => {
        if (effectiveDiet) {
          if (
            !checkDietCompatibility(effectiveDiet, {
              name: d.name,
              vegType: d.vegType,
              jainFriendly: d.jainFriendly,
            }).allowed
          ) {
            return false;
          }
        }
        if (excludedAllergens.length > 0) {
          if (
            !checkAllergenSafety(excludedAllergens, {
              name: d.name,
              allergens: d.allergens.map((a) => a.allergen),
              allergensKnown: d.allergensKnown,
            }).allowed
          ) {
            return false;
          }
        }
        if (query.maxPrice != null && d.price > query.maxPrice) return false;
        if (query.minSpice != null && d.spiceLevel < query.minSpice) return false;
        if (query.maxSpice != null && d.spiceLevel > query.maxSpice) return false;
        if (query.maxEta != null && d.prepMinutes + travelMinutes > query.maxEta) {
          return false;
        }
        if (query.q) {
          const ql = query.q.toLowerCase();
          const matchRestaurant =
            r.name.toLowerCase().includes(ql) ||
            r.cuisine.toLowerCase().includes(ql);
          if (!matchRestaurant && !d.name.toLowerCase().includes(ql)) {
            return false;
          }
        }
        return true;
      });

      const hasDishFilters =
        effectiveDiet != null ||
        excludedAllergens.length > 0 ||
        query.maxPrice != null ||
        query.minSpice != null ||
        query.maxSpice != null ||
        query.maxEta != null ||
        Boolean(query.q);

      if (hasDishFilters && safeDishes.length === 0) continue;

      const minPrep =
        safeDishes.length > 0
          ? Math.min(...safeDishes.map((d) => d.prepMinutes))
          : r.dishes.length > 0
            ? Math.min(...r.dishes.map((d) => d.prepMinutes))
            : 15;
      const estimatedEtaMinutes = minPrep + travelMinutes;

      const safeSummary = toSafeRestaurantSummary(r);
      results.push({
        ...safeSummary,
        availableNow: availability.available,
        unavailableReason: availability.reason ?? null,
        distanceKm,
        travelMinutes,
        estimatedEtaMinutes,
        matchingDishCount: safeDishes.length,
        minDishPrice:
          safeDishes.length > 0
            ? Math.min(...safeDishes.map((d) => d.price))
            : null,
        topDishes: safeDishes
          .sort((a, b) => b.rating - a.rating)
          .slice(0, 3)
          .map((d) => ({
            id: d.id,
            name: d.name,
            price: d.price,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
            spiceLevel: d.spiceLevel,
            prepMinutes: d.prepMinutes,
            estimatedEtaMinutes: d.prepMinutes + travelMinutes,
            rating: d.rating,
            allergens: d.allergens.map((a) => a.allergen),
          })),
      });
    }

    // Sort open first, then rating desc, then ETA asc
    results.sort((a, b) => {
      if (a.availableNow !== b.availableNow) return a.availableNow ? -1 : 1;
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.estimatedEtaMinutes - b.estimatedEtaMinutes;
    });

    return {
      restaurants: results.slice(0, query.limit),
      total: results.length,
      appliedFilters: {
        city: query.city ? normalizeCity(query.city) : null,
        cuisine: query.cuisine ?? null,
        diet: effectiveDiet ?? null,
        excludedAllergens,
        maxPrice: query.maxPrice ?? null,
        minRating: query.minRating ?? null,
        minSpice: query.minSpice ?? null,
        maxSpice: query.maxSpice ?? null,
        maxEta: query.maxEta ?? null,
        openOnly: Boolean(query.openOnly),
      },
    };
  }

  async getRestaurantById(restaurantId: string, userId?: string) {
    const r = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
    });
    if (!r) {
      throw new NotFoundError(
        "RESTAURANT_NOT_FOUND",
        `Restaurant "${restaurantId}" was not found.`
      );
    }

    const now = this.clock();
    const userCtx = await this.resolveUserContext(userId, r.city);
    const availability = evaluateRestaurantAvailability(r, now, {
      enforceSchedule: this.enforceOpenHours,
    });
    const distanceKm = haversineDistanceKm(
      { lat: r.lat, lng: r.lng },
      userCtx.location
    );
    const travelMinutes = calculateTravelMinutes(distanceKm);

    return {
      ...toSafeRestaurantSummary(r),
      lat: r.lat,
      lng: r.lng,
      availableNow: availability.available,
      unavailableReason: availability.reason ?? null,
      unavailableMessage: availability.message ?? null,
      distanceKm,
      travelMinutes,
    };
  }

  async getMenu(
    restaurantId: string,
    rawFilters: {
      diet?: DietType;
      jain?: boolean;
      maxPrice?: number;
      minSpice?: number;
      maxSpice?: number;
      maxEta?: number;
      safeOnly?: boolean;
    } = {},
    userId?: string
  ) {
    const r = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      include: {
        dishes: {
          include: { allergens: true },
          orderBy: [{ rating: "desc" }, { price: "asc" }],
        },
      },
    });
    if (!r) {
      throw new NotFoundError(
        "RESTAURANT_NOT_FOUND",
        `Restaurant "${restaurantId}" was not found.`
      );
    }

    const now = this.clock();
    const userCtx = await this.resolveUserContext(userId, r.city);
    const availability = evaluateRestaurantAvailability(r, now, {
      enforceSchedule: this.enforceOpenHours,
    });
    const distanceKm = haversineDistanceKm(
      { lat: r.lat, lng: r.lng },
      userCtx.location
    );
    const travelMinutes = calculateTravelMinutes(distanceKm);
    const effectiveDiet = rawFilters.jain
      ? "jain"
      : rawFilters.diet ?? userCtx.diet;
    const userAllergens = expandUserAllergens(userCtx.allergens ?? []);

    const dishes = [];
    for (const d of r.dishes) {
      const dishAllergens = d.allergens.map((a) => a.allergen);
      const dietCheck = effectiveDiet
        ? checkDietCompatibility(effectiveDiet, {
            name: d.name,
            vegType: d.vegType,
            jainFriendly: d.jainFriendly,
          })
        : { allowed: true };
      const allergenCheck = checkAllergenSafety(userAllergens, {
        name: d.name,
        allergens: dishAllergens,
        allergensKnown: d.allergensKnown,
      });

      const isSafeForUser = dietCheck.allowed && allergenCheck.allowed;
      const estimatedEtaMinutes = d.prepMinutes + travelMinutes;

      if (rawFilters.safeOnly && !isSafeForUser) continue;
      if (rawFilters.maxPrice != null && d.price > rawFilters.maxPrice) continue;
      if (rawFilters.minSpice != null && d.spiceLevel < rawFilters.minSpice) continue;
      if (rawFilters.maxSpice != null && d.spiceLevel > rawFilters.maxSpice) continue;
      if (rawFilters.maxEta != null && estimatedEtaMinutes > rawFilters.maxEta) continue;

      dishes.push({
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: dishAllergens,
        allergensKnown: d.allergensKnown,
        price: d.price,
        prepMinutes: d.prepMinutes,
        estimatedEtaMinutes,
        rating: d.rating,
        isSafeForUser,
        safetyWarning: isSafeForUser
          ? null
          : dietCheck.reason ?? allergenCheck.reason ?? "Incompatible with profile",
      });
    }

    return {
      restaurant: {
        ...toSafeRestaurantSummary(r),
        availableNow: availability.available,
        unavailableReason: availability.reason ?? null,
        distanceKm,
        travelMinutes,
      },
      dishes,
      totalDishes: dishes.length,
    };
  }
}

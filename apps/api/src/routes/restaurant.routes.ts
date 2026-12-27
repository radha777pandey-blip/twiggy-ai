import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { DietTypeSchema } from "@twiggy/shared";
import { z } from "zod";
import {
  SearchRestaurantsQuerySchema,
  type RestaurantService,
} from "../services/restaurant.service.js";
import { extractBearerToken } from "../middleware/auth.js";
import type { JwtService } from "../security/jwt.js";

const MenuQuerySchema = z.object({
  diet: DietTypeSchema.optional(),
  jain: z.coerce.boolean().optional(),
  maxPrice: z.coerce.number().int().positive().max(100000).optional(),
  minSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxEta: z.coerce.number().int().positive().max(240).optional(),
  safeOnly: z.coerce.boolean().optional(),
});

async function resolveOptionalUserId(
  authHeader: string | undefined,
  jwtService: JwtService
): Promise<string | undefined> {
  const token = extractBearerToken(authHeader);
  if (!token) return undefined;
  try {
    const claims = await jwtService.verify(token);
    return claims.sub;
  } catch {
    return undefined;
  }
}

export function registerRestaurantRoutes(
  app: FastifyInstance,
  restaurantService: RestaurantService,
  jwtService: JwtService,
  _requireAuth?: preHandlerHookHandler
): void {
  app.get("/api/restaurants", async (request) => {
    const query = SearchRestaurantsQuerySchema.parse(request.query);
    const userId = await resolveOptionalUserId(
      request.headers.authorization,
      jwtService
    );
    return restaurantService.searchRestaurants(query, userId);
  });

  app.get<{ Params: { id: string } }>(
    "/api/restaurants/:id",
    async (request) => {
      const userId = await resolveOptionalUserId(
        request.headers.authorization,
        jwtService
      );
      return restaurantService.getRestaurantById(request.params.id, userId);
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/restaurants/:id/menu",
    async (request) => {
      const filters = MenuQuerySchema.parse(request.query);
      const userId = await resolveOptionalUserId(
        request.headers.authorization,
        jwtService
      );
      return restaurantService.getMenu(request.params.id, filters, userId);
    }
  );
}

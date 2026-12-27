import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import { EvalTokenInputSchema } from "@twiggy/shared";
import {
  CreateAddressInputSchema,
  LoginInputSchema,
  SignupInputSchema,
  UpdateProfileInputSchema,
  type AuthService,
} from "../services/auth.service.js";
import type { AppConfig } from "../config.js";

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  requireAuth: preHandlerHookHandler,
  config: AppConfig
): void {
  app.post("/api/auth/signup", async (request, reply) => {
    const body = SignupInputSchema.parse(request.body);
    const result = await authService.signup(body);
    return reply.code(201).send(result);
  });

  app.post("/api/auth/login", async (request, reply) => {
    const body = LoginInputSchema.parse(request.body);
    const result = await authService.login(body);
    return reply.code(200).send(result);
  });

  // Mandatory evaluation endpoint: creates a fresh isolated user per request
  app.post(
    "/api/eval/token",
    {
      config: {
        rateLimit: {
          max: config.evalRateLimitMax,
          timeWindow: config.rateLimitWindowMs,
        },
      },
    },
    async (request, reply) => {
      const body = EvalTokenInputSchema.parse(request.body);
      const result = await authService.createEvalToken(body);
      return reply.code(201).send(result);
    }
  );

  app.get("/api/profile", { preHandler: requireAuth }, async (request) => {
    return authService.getProfile(request.authUser!.id);
  });

  app.patch("/api/profile", { preHandler: requireAuth }, async (request) => {
    const body = UpdateProfileInputSchema.parse(request.body);
    return authService.updateProfile(request.authUser!.id, body);
  });

  app.post(
    "/api/addresses",
    { preHandler: requireAuth },
    async (request, reply) => {
      const body = CreateAddressInputSchema.parse(request.body);
      const address = await authService.addAddress(request.authUser!.id, body);
      return reply.code(201).send(address);
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/api/addresses/:id",
    { preHandler: requireAuth },
    async (request, reply) => {
      await authService.deleteAddress(request.authUser!.id, request.params.id);
      return reply.code(204).send();
    }
  );
}

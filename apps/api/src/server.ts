import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { PrismaClient } from "@twiggy/database";
import { ZodError } from "zod";
import type { AppConfig } from "./config.js";
import { AppError } from "./errors.js";
import { JwtService } from "./security/jwt.js";
import { createAuthMiddleware } from "./middleware/auth.js";
import { AuthService } from "./services/auth.service.js";
import { RestaurantService } from "./services/restaurant.service.js";
import { CartService } from "./services/cart.service.js";
import { OrderService } from "./services/order.service.js";
import { OrderSimulator } from "./simulator/order-simulator.js";
import {
  createCommerceToolRegistrar,
  type McpToolRegistrar,
} from "@twiggy/mcp-server";
import type { GenieAgent } from "@twiggy/agent";
import { registerAuthRoutes } from "./routes/auth.routes.js";
import { registerRestaurantRoutes } from "./routes/restaurant.routes.js";
import { registerCartRoutes } from "./routes/cart.routes.js";
import { registerOrderRoutes } from "./routes/order.routes.js";
import { registerMcpRoutes } from "./routes/mcp.routes.js";
import { registerAgentRoutes } from "./routes/agent.routes.js";

export interface AppDependencies {
  config: AppConfig;
  prisma: PrismaClient;
  clock?: () => Date;
  /** Optional MCP tool registrar (Phase 3B plugs in the 8 commerce tools here). */
  mcpToolRegistrar?: McpToolRegistrar;
  /** Optional GenieAgent override for testing. */
  agent?: GenieAgent;
}

export interface TwiggyApp {
  fastify: FastifyInstance;
  services: {
    jwt: JwtService;
    auth: AuthService;
    restaurants: RestaurantService;
    cart: CartService;
    orders: OrderService;
    simulator: OrderSimulator;
  };
}

export async function createApp(deps: AppDependencies): Promise<TwiggyApp> {
  const { config, prisma } = deps;
  const clock = deps.clock ?? (() => new Date());

  const fastify = Fastify({
    logger: {
      level: config.logLevel,
      redact: [
        "req.headers.authorization",
        "body.password",
        "*.password",
        "*.passwordHash",
        "*.token",
        "*.apiKey",
        "*.secret",
        "*.confirmationId",
      ],
    },
    trustProxy: true,
    bodyLimit: 1024 * 1024, // 1 MiB
  });

  fastify.decorateRequest("authUser", null);

  await fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // curl / MCP / server-to-server
      if (config.corsOrigins.includes("*") || config.corsOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(new Error("CORS origin not allowed"), false);
    },
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id", "Idempotency-Key"],
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  });

  await fastify.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindowMs,
  });

  // Centralized error handler — never leak internal stack traces or secrets
  fastify.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload or query parameters.",
          issues: error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      });
    }

    const maybeFastify = error as { statusCode?: number; code?: string; message?: string };
    if (maybeFastify.code === "P2002" || maybeFastify.code === "P2034") {
      return reply.code(409).send({
        error: {
          code: maybeFastify.code === "P2034" ? "CONCURRENCY_CONFLICT" : "UNIQUE_CONFLICT",
          message: "A conflicting concurrent operation occurred. Please retry.",
        },
      });
    }
    if (maybeFastify.statusCode === 429) {
      return reply.code(429).send({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please slow down and try again.",
        },
      });
    }
    if (
      typeof maybeFastify.statusCode === "number" &&
      maybeFastify.statusCode >= 400 &&
      maybeFastify.statusCode < 500
    ) {
      return reply.code(maybeFastify.statusCode).send({
        error: {
          code: maybeFastify.code ?? "BAD_REQUEST",
          message:
            maybeFastify.statusCode === 413
              ? "Request body exceeds allowed size limit."
              : "Invalid or malformed request.",
        },
      });
    }

    request.log.error({ err: error }, "Unhandled server error");
    return reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected internal error occurred.",
      },
    });
  });

  const jwtService = new JwtService(config.jwtSecret);
  const authService = new AuthService(prisma, jwtService, config);
  const restaurantService = new RestaurantService(
    prisma,
    clock,
    config.enforceOpenHours
  );
  const cartService = new CartService(prisma, clock, config.enforceOpenHours);
  const orderService = new OrderService(
    prisma,
    config.orderConfirmationTtlSeconds,
    clock,
    config.enforceOpenHours
  );
  const orderSimulator = new OrderSimulator(prisma, clock);
  const requireAuth = createAuthMiddleware(jwtService, prisma);

  // Health & readiness probes
  fastify.get("/health", async () => ({
    status: "ok",
    service: "twiggy-ai-api",
    timestamp: clock().toISOString(),
  }));

  fastify.get("/ready", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: "ready", database: "connected" };
    } catch {
      return reply.code(503).send({ status: "not_ready", database: "disconnected" });
    }
  });

  const mcpToolRegistrar =
    deps.mcpToolRegistrar ??
    createCommerceToolRegistrar({
      restaurants: restaurantService,
      cart: cartService,
      orders: orderService,
    });

  registerAuthRoutes(fastify, authService, requireAuth, config);
  registerRestaurantRoutes(fastify, restaurantService, jwtService, requireAuth);
  registerCartRoutes(fastify, cartService, requireAuth);
  registerOrderRoutes(fastify, orderService, orderSimulator, requireAuth, config);
  registerMcpRoutes(fastify, requireAuth, mcpToolRegistrar);
  registerAgentRoutes(fastify, {
    prisma,
    authService,
    cartService,
    config,
    requireAuth,
    agent: deps.agent,
  });

  return {
    fastify,
    services: {
      jwt: jwtService,
      auth: authService,
      restaurants: restaurantService,
      cart: cartService,
      orders: orderService,
      simulator: orderSimulator,
    },
  };
}

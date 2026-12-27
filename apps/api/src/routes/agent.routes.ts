import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { PrismaClient } from "@twiggy/database";
import {
  createInitialGenieState,
  GenieAgent,
  parseGenieState,
  type GenieChatMessage,
} from "@twiggy/agent";
import { z } from "zod";
import {
  ForbiddenError,
  NotFoundError,
  AppError,
} from "../errors.js";
import { extractBearerToken } from "../middleware/auth.js";
import type { AuthService } from "../services/auth.service.js";
import type { CartService } from "../services/cart.service.js";
import type { AppConfig } from "../config.js";

const CreateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

const SendMessageSchema = z.object({
  message: z.string().trim().min(1).max(2000),
});

function formatCartSummaryForAgent(cart: Awaited<ReturnType<CartService["getCart"]>>): string {
  if (!cart.restaurant || cart.items.length === 0) {
    return "Cart is currently empty.";
  }
  const lines = cart.items.map(
    (i) =>
      `- ${i.quantity}x ${i.name} (dishId=${i.dishId}, ₹${i.unitPrice} each, spice=${i.spiceLevel}/5, ${i.vegType}${i.jainFriendly ? ", jain" : ""})`
  );
  return [
    `Restaurant: ${cart.restaurant.name} (${cart.restaurant.id})`,
    ...lines,
    `Subtotal: ₹${cart.pricing.subtotal}, Delivery: ₹${cart.pricing.deliveryFee}, Tax: ₹${cart.pricing.taxes}, Total: ₹${cart.pricing.total}`,
    cart.eta ? `Estimated ETA: ${cart.eta.estimatedMinutes} min` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function resolveMcpUrl(app: FastifyInstance, config: AppConfig): string {
  if (config.mcpInternalUrl) return config.mcpInternalUrl;
  const addr = app.server.address();
  if (addr && typeof addr === "object" && "port" in addr) {
    return `http://127.0.0.1:${addr.port}/mcp`;
  }
  return `http://127.0.0.1:${config.port}/mcp`;
}

export function registerAgentRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    authService: AuthService;
    cartService: CartService;
    config: AppConfig;
    requireAuth: preHandlerHookHandler;
    agent?: GenieAgent | null;
  }
): void {
  const { prisma, authService, cartService, config, requireAuth } = deps;

  const getAgent = (): GenieAgent => {
    if (deps.agent) return deps.agent;
    if (!config.googleApiKey) {
      throw new AppError(
        503,
        "GENIE_NOT_CONFIGURED",
        "Genie AI is not configured. Set GOOGLE_GENERATIVE_AI_API_KEY in .env."
      );
    }
    return new GenieAgent({
      apiKey: config.googleApiKey,
      model: config.geminiModel,
    });
  };

  app.post(
    "/api/chat/conversations",
    { preHandler: requireAuth },
    async (request, reply) => {
      const body = CreateConversationSchema.parse(request.body ?? {});
      const profile = await authService.getProfile(request.authUser!.id);
      const initialState = createInitialGenieState({
        diet: profile.diet,
        allergens: profile.allergens,
        defaultBudget: profile.defaultBudget,
      });

      const conversation = await prisma.agentConversation.create({
        data: {
          userId: request.authUser!.id,
          title: body.title ?? "New Chat",
          state: initialState as any,
        },
        select: {
          id: true,
          title: true,
          state: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      return reply.code(201).send(conversation);
    }
  );

  app.get(
    "/api/chat/conversations",
    { preHandler: requireAuth },
    async (request) => {
      const conversations = await prisma.agentConversation.findMany({
        where: { userId: request.authUser!.id },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          title: true,
          state: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { messages: true } },
        },
      });
      return { conversations };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/chat/conversations/:id",
    { preHandler: requireAuth },
    async (request) => {
      const conv = await prisma.agentConversation.findUnique({
        where: { id: request.params.id },
        include: {
          messages: { orderBy: { createdAt: "asc" } },
        },
      });
      if (!conv) {
        throw new NotFoundError("CONVERSATION_NOT_FOUND", "Conversation not found.");
      }
      if (conv.userId !== request.authUser!.id) {
        throw new ForbiddenError("FORBIDDEN", "You do not own this conversation.");
      }
      return {
        id: conv.id,
        title: conv.title,
        state: parseGenieState(conv.state),
        messages: conv.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          toolCalls: m.toolCalls,
          metadata: m.metadata,
          createdAt: m.createdAt.toISOString(),
        })),
        createdAt: conv.createdAt.toISOString(),
        updatedAt: conv.updatedAt.toISOString(),
      };
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/api/chat/conversations/:id",
    { preHandler: requireAuth },
    async (request, reply) => {
      const conv = await prisma.agentConversation.findUnique({
        where: { id: request.params.id },
        select: { id: true, userId: true },
      });
      if (!conv) {
        throw new NotFoundError("CONVERSATION_NOT_FOUND", "Conversation not found.");
      }
      if (conv.userId !== request.authUser!.id) {
        throw new ForbiddenError("FORBIDDEN", "You do not own this conversation.");
      }
      await prisma.agentConversation.delete({ where: { id: conv.id } });
      return reply.code(204).send();
    }
  );

  async function loadTurnContext(userId: string, conversationId: string) {
    const [conv, profile, cart] = await Promise.all([
      prisma.agentConversation.findUnique({
        where: { id: conversationId },
        include: {
          messages: {
            where: { role: { in: ["user", "assistant"] } },
            orderBy: { createdAt: "asc" },
            take: 24,
          },
        },
      }),
      authService.getProfile(userId),
      cartService.getCart(userId),
    ]);
    if (!conv) {
      throw new NotFoundError("CONVERSATION_NOT_FOUND", "Conversation not found.");
    }
    if (conv.userId !== userId) {
      throw new ForbiddenError("FORBIDDEN", "You do not own this conversation.");
    }

    const history: GenieChatMessage[] = conv.messages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

    return {
      conv,
      profile,
      cart,
      state: parseGenieState(conv.state),
      history,
    };
  }

  // Non-streaming turn endpoint (ideal for automated evals & API integrations)
  app.post<{ Params: { id: string } }>(
    "/api/chat/conversations/:id/messages",
    { preHandler: requireAuth },
    async (request) => {
      const { message } = SendMessageSchema.parse(request.body);
      const bearerToken = extractBearerToken(request.headers.authorization)!;
      const userId = request.authUser!.id;
      const agent = getAgent();
      const ctx = await loadTurnContext(userId, request.params.id);

      await prisma.agentMessage.create({
        data: {
          conversationId: ctx.conv.id,
          role: "user",
          content: message,
        },
      });

      const result = await agent.runTurn({
        mcpUrl: resolveMcpUrl(app, config),
        bearerToken,
        userProfile: {
          name: ctx.profile.name,
          city: ctx.profile.city,
          diet: ctx.profile.diet,
          allergens: ctx.profile.allergens,
          defaultBudget: ctx.profile.defaultBudget,
        },
        state: ctx.state,
        history: ctx.history,
        userMessage: message,
        currentCartSummary: formatCartSummaryForAgent(ctx.cart),
      });

      const title =
        ctx.conv.title === "New Chat" && ctx.history.length === 0
          ? message.slice(0, 60)
          : ctx.conv.title;

      await prisma.$transaction([
        prisma.agentMessage.create({
          data: {
            conversationId: ctx.conv.id,
            role: "assistant",
            content: result.text,
            toolCalls: result.toolTraces as any,
            metadata: {
              model: agent.modelId,
              usage: result.usage,
              latencyMs: result.latencyMs,
              discoveredTools: result.discoveredTools,
            },
          },
        }),
        prisma.agentConversation.update({
          where: { id: ctx.conv.id },
          data: {
            title,
            state: result.state as any,
          },
        }),
      ]);

      const updatedCart = await cartService.getCart(userId);
      return {
        message: result.text,
        toolTraces: result.toolTraces,
        discoveredTools: result.discoveredTools,
        state: result.state,
        cart: updatedCart,
        usage: result.usage,
        latencyMs: result.latencyMs,
        model: agent.modelId,
      };
    }
  );

  // SSE streaming endpoint (powers live Genie chat UI in Phase 5)
  app.post<{ Params: { id: string } }>(
    "/api/chat/conversations/:id/stream",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { message } = SendMessageSchema.parse(request.body);
      const bearerToken = extractBearerToken(request.headers.authorization)!;
      const userId = request.authUser!.id;
      const agent = getAgent();
      const reqOrigin = request.headers.origin;
      const allowOrigin =
        reqOrigin &&
        (config.corsOrigins.includes("*") || config.corsOrigins.includes(reqOrigin))
          ? reqOrigin
          : undefined;

      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        ...(allowOrigin
          ? {
              "Access-Control-Allow-Origin": allowOrigin,
              "Access-Control-Allow-Credentials": "true",
              Vary: "Origin",
            }
          : {}),
      });

      const sendEvent = (event: string, data: unknown) => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      // Flush an immediate progress event so the UI reacts in < 200ms instead of staring at a blank spinner
      sendEvent("status", { type: "status", label: "Loading profile & cart..." });

      try {
        const ctx = await loadTurnContext(userId, request.params.id);

        // Persist user message without blocking Genie tool connection / LLM startup
        const userMsgPromise = prisma.agentMessage.create({
          data: {
            conversationId: ctx.conv.id,
            role: "user",
            content: message,
          },
        });
        userMsgPromise.catch(() => {});

        for await (const ev of agent.streamTurn({
          mcpUrl: resolveMcpUrl(app, config),
          bearerToken,
          userProfile: {
            name: ctx.profile.name,
            city: ctx.profile.city,
            diet: ctx.profile.diet,
            allergens: ctx.profile.allergens,
            defaultBudget: ctx.profile.defaultBudget,
          },
          state: ctx.state,
          history: ctx.history,
          userMessage: message,
          currentCartSummary: formatCartSummaryForAgent(ctx.cart),
        })) {
          if (ev.type === "done") {
            await userMsgPromise;
            const title =
              ctx.conv.title === "New Chat" && ctx.history.length === 0
                ? message.slice(0, 60)
                : ctx.conv.title;

            await prisma.$transaction([
              prisma.agentMessage.create({
                data: {
                  conversationId: ctx.conv.id,
                  role: "assistant",
                  content: ev.text,
                  toolCalls: ev.toolTraces as any,
                  metadata: {
                    model: agent.modelId,
                    usage: ev.usage,
                    latencyMs: ev.latencyMs,
                    discoveredTools: ev.discoveredTools,
                  },
                },
              }),
              prisma.agentConversation.update({
                where: { id: ctx.conv.id },
                data: {
                  title,
                  state: ev.state as any,
                },
              }),
            ]);
          }

          sendEvent(ev.type, ev);
        }
        await userMsgPromise;
      } catch (err) {
        const msg =
          err instanceof AppError
            ? err.message
            : "Failed to complete Genie streaming response.";
        sendEvent("error", {
          type: "error",
          message: msg,
        });
        request.log.error({ err }, "Genie SSE stream error");
      } finally {
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );
}

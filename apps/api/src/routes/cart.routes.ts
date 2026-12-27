import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import {
  AddToCartInputSchema,
  UpdateCartItemInputSchema,
  type CartService,
} from "../services/cart.service.js";

export function registerCartRoutes(
  app: FastifyInstance,
  cartService: CartService,
  requireAuth: preHandlerHookHandler
): void {
  app.get("/api/cart", { preHandler: requireAuth }, async (request) => {
    return cartService.getCart(request.authUser!.id);
  });

  app.post(
    "/api/cart/items",
    { preHandler: requireAuth },
    async (request, reply) => {
      const body = AddToCartInputSchema.parse(request.body);
      const cart = await cartService.addItem(request.authUser!.id, body);
      return reply.code(201).send(cart);
    }
  );

  app.patch<{ Params: { id: string } }>(
    "/api/cart/items/:id",
    { preHandler: requireAuth },
    async (request) => {
      const body = UpdateCartItemInputSchema.parse(request.body);
      return cartService.updateItemQuantity(
        request.authUser!.id,
        request.params.id,
        body
      );
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/api/cart/items/:id",
    { preHandler: requireAuth },
    async (request) => {
      return cartService.removeItem(request.authUser!.id, request.params.id);
    }
  );

  app.delete("/api/cart", { preHandler: requireAuth }, async (request) => {
    return cartService.clearCart(request.authUser!.id);
  });
}

import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import {
  handleMcpHttpRequest,
  type McpRequestContext,
  type McpToolRegistrar,
} from "@twiggy/mcp-server";

/**
 * Mounts the official MCP Streamable HTTP endpoint at `/mcp` (stateless mode).
 *
 * Security guarantees:
 *   - Every HTTP method (POST, GET, DELETE) requires a verified Bearer JWT
 *     backed by a real PostgreSQL user record (`requireAuth`).
 *   - User identity is passed via immutable `McpRequestContext` derived solely
 *     from `request.authUser`, never from JSON-RPC tool arguments.
 *   - Raw Bearer tokens are never copied into `req.auth.token` or logs.
 *   - GET and DELETE return spec-compliant 405 Method Not Allowed in stateless mode.
 */
export function registerMcpRoutes(
  app: FastifyInstance,
  requireAuth: preHandlerHookHandler,
  registerTools?: McpToolRegistrar
): void {
  app.post(
    "/mcp",
    {
      preHandler: requireAuth,
      bodyLimit: 512 * 1024,
    },
    async (request, reply) => {
      const authUser = request.authUser!;
      const context: McpRequestContext = Object.freeze({
        userId: authUser.id,
        role: authUser.role,
        isEval: authUser.isEval,
        requestId: request.id,
      });

      // Prevent Fastify from sending headers after the MCP SDK transport takes over
      reply.hijack();

      try {
        await handleMcpHttpRequest({
          req: request.raw,
          res: reply.raw,
          parsedBody: request.body,
          context,
          registerTools,
        });
      } catch (err) {
        request.log.error({ err, requestId: request.id }, "MCP transport error");
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "Content-Type": "application/json" });
          reply.raw.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: {
                code: -32603,
                message: "Internal server error",
              },
              id: null,
            })
          );
        } else if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    }
  );

  // Stateless Streamable HTTP does not support standalone SSE GET or session DELETE
  const methodNotAllowed = async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply
      .code(405)
      .header("Allow", "POST")
      .send({
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: "Method not allowed in stateless MCP mode. Use POST /mcp.",
        },
        id: null,
      });
  };

  app.get("/mcp", { preHandler: requireAuth }, methodNotAllowed);
  app.delete("/mcp", { preHandler: requireAuth }, methodNotAllowed);
}

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { UserRole } from "@twiggy/shared";

/**
 * Exact tool names reserved for Phase 3B (not yet registered in Phase 3A).
 */
export const MCP_REQUIRED_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpRequiredToolName = (typeof MCP_REQUIRED_TOOLS)[number];

export const MCP_SERVER_INFO = {
  name: "twiggy-ai-mcp",
  version: "0.1.0",
} as const;

/**
 * Immutable authenticated execution context derived strictly from the verified
 * Bearer JWT + PostgreSQL user lookup. NEVER accept userId from LLM tool args.
 */
export interface McpRequestContext {
  readonly userId: string;
  readonly role: UserRole;
  readonly isEval: boolean;
  readonly requestId: string;
}

/**
 * Hook allowing Phase 3B (and protocol unit tests) to register typed MCP tools
 * against a request-scoped McpServer bound to the authenticated user context.
 */
export type McpToolRegistrar = (
  server: McpServer,
  context: McpRequestContext
) => void;

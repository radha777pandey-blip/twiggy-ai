import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { jsonSchema, tool, type ToolSet } from "ai";
import type { GenieState, ToolExecutionTrace } from "./state.js";

const SECRET_HINT_REGEX =
  /(bearer\s+[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]{10,}|postgres(?:ql)?:\/\/[^\s]+|AIza[0-9A-Za-z_-]{20,})/gi;

function redactSensitiveText(input: string): string {
  return input.replace(SECRET_HINT_REGEX, "[REDACTED]");
}

/**
 * Removes JSON Schema keywords that Gemini's function-declaration parser rejects
 * while preserving exact property types, enums, descriptions, and required lists.
 */
function sanitizeJsonSchemaForGemini(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { type: "object", properties: {} };
  }
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === "$schema" || k === "additionalProperties") continue;
    if (k === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
      const cleanProps: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        cleanProps[pk] = sanitizeJsonSchemaForGemini(pv);
      }
      copy.properties = cleanProps;
    } else if (k === "items" && v && typeof v === "object") {
      copy.items = sanitizeJsonSchemaForGemini(v);
    } else {
      copy[k] = v;
    }
  }
  if (!copy.type && copy.properties) {
    copy.type = "object";
  }
  if (copy.type === "object" && !copy.properties) {
    copy.properties = {};
  }
  return copy;
}

function summarizeInput(input: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k.toLowerCase().includes("confirmationid") && typeof v === "string") {
      safe[k] = `${v.slice(0, 6)}...[redacted]`;
    } else if (k.toLowerCase().includes("token") || k.toLowerCase().includes("secret")) {
      safe[k] = "[redacted]";
    } else {
      safe[k] = v;
    }
  }
  return safe;
}

function summarizeResult(toolName: string, data: unknown, isError: boolean): string {
  if (isError) {
    const err = (data as { error?: { code?: string; message?: string } })?.error;
    return err?.code
      ? `${err.code}: ${err.message ?? "Blocked"}`
      : "Tool returned an error.";
  }
  const obj = (data ?? {}) as Record<string, any>;
  switch (toolName) {
    case "search_restaurants":
      return `Found ${obj.restaurants?.length ?? 0} matching restaurant(s) (total ${obj.total ?? 0}).`;
    case "get_menu":
      return `Loaded ${obj.totalDishes ?? obj.dishes?.length ?? 0} dish(es) from ${obj.restaurant?.name ?? "restaurant"}.`;
    case "add_to_cart":
      return `Cart updated: ${obj.totalUnits ?? 0} unit(s), total ₹${obj.pricing?.total ?? 0} (v${obj.version ?? "?"}).`;
    case "view_cart":
      return obj.totalUnits > 0
        ? `Cart has ${obj.totalUnits} unit(s), total ₹${obj.pricing?.total ?? 0}.`
        : "Cart is empty.";
    case "preview_order":
      return `Preview ready: total ₹${obj.pricing?.total ?? 0}, ETA ${obj.eta?.estimatedMinutes ?? "?"}m${obj.highValueRequiresExtraConfirm ? " (high-value > ₹2000 requires second confirmation)" : ""}.`;
    case "place_order":
      return `Order placed: ${obj.id ?? "?"} (status ${obj.status ?? "PLACED"}, total ₹${obj.pricing?.total ?? 0}).`;
    case "track_order":
      return `Order ${obj.id ?? "?"} is ${obj.status ?? "unknown"}.`;
    case "cancel_order":
      return `Order ${obj.id ?? "?"} status is ${obj.status ?? "CANCELLED"}.`;
    default:
      return "Completed.";
  }
}

export interface McpBridgeSession {
  tools: ToolSet;
  discoveredToolNames: string[];
  traces: ToolExecutionTrace[];
  state: GenieState;
  close: () => Promise<void>;
}

export interface OpenMcpBridgeOptions {
  mcpUrl: string;
  bearerToken: string;
  state: GenieState;
  userExplicitlyConfirmed: boolean;
  onToolTrace?: (trace: ToolExecutionTrace) => void;
}

/**
 * Connects to the real remote MCP endpoint (`/mcp`) with the authenticated user's
 * Bearer JWT, discovers tools dynamically via `listTools()`, wraps them for
 * Vercel AI SDK v7, records REAL execution traces, and enforces the trusted
 * confirmation gate before `place_order` can ever hit `/mcp`.
 */
const TOOLS_CACHE_TTL_MS = 5 * 60 * 1000;
const toolsCache = new Map<
  string,
  { expiresAt: number; tools: Awaited<ReturnType<Client["listTools"]>>["tools"] }
>();

export async function openMcpBridge(
  options: OpenMcpBridgeOptions
): Promise<McpBridgeSession> {
  const transport = new StreamableHTTPClientTransport(new URL(options.mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
      },
    },
  });

  const client = new Client({
    name: "twiggy-genie-agent",
    version: "0.1.0",
  });

  await client.connect(transport);

  // Cache only static tool metadata (schemas/descriptions — zero user data).
  // Every actual tool invocation still hits /mcp with the user's Bearer JWT.
  const cached = toolsCache.get(options.mcpUrl);
  let mcpTools: Awaited<ReturnType<Client["listTools"]>>["tools"];
  if (cached && cached.expiresAt > Date.now()) {
    mcpTools = cached.tools;
  } else {
    const listed = await client.listTools();
    mcpTools = listed.tools;
    toolsCache.set(options.mcpUrl, {
      expiresAt: Date.now() + TOOLS_CACHE_TTL_MS,
      tools: mcpTools,
    });
  }

  const traces: ToolExecutionTrace[] = [];
  const state: GenieState = { ...options.state };
  const previewCalledThisTurn = { value: false };
  const aiTools: ToolSet = {};
  const discoveredToolNames: string[] = [];

  for (const mcpTool of mcpTools) {
    discoveredToolNames.push(mcpTool.name);
    const cleanedSchema = sanitizeJsonSchemaForGemini(mcpTool.inputSchema);

    aiTools[mcpTool.name] = tool({
      description: mcpTool.description ?? mcpTool.name,
      inputSchema: jsonSchema(cleanedSchema as any),
      execute: async (rawArgs, execOpts) => {
        const args = (rawArgs ?? {}) as Record<string, unknown>;
        // Strip any LLM-supplied userId defensively
        delete args.userId;

        const toolCallId =
          execOpts.toolCallId || `tc_${Date.now()}_${traces.length}`;
        const start = Date.now();

        // ===== TRUSTED-CODE CONFIRMATION GATE FOR place_order =====
        if (mcpTool.name === "place_order") {
          const blocked = (code: string, message: string) => {
            const trace: ToolExecutionTrace = {
              toolCallId,
              toolName: mcpTool.name,
              inputSummary: summarizeInput(args),
              status: "blocked",
              resultSummary: `${code}: ${message}`,
              durationMs: Date.now() - start,
              isError: true,
            };
            traces.push(trace);
            options.onToolTrace?.(trace);
            return { error: { code, message } };
          };

          if (previewCalledThisTurn.value) {
            return blocked(
              "CONFIRMATION_REQUIRED",
              "Cannot place order in the same turn as preview_order. Show the preview and ask the user to explicitly confirm first."
            );
          }
          if (!state.pendingConfirmationId) {
            return blocked(
              "NO_PENDING_CONFIRMATION",
              "No pending order confirmation exists. Call preview_order first and ask the user to explicitly confirm."
            );
          }
          if (!options.userExplicitlyConfirmed) {
            return blocked(
              "EXPLICIT_CONFIRMATION_REQUIRED",
              "The user has not explicitly confirmed placing this order. Ask them to reply 'yes, place my order' after reviewing the total."
            );
          }
          if (state.pendingHighValueConfirm && !state.highValueConfirmPrompted) {
            state.highValueConfirmPrompted = true;
            return blocked(
              "HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED",
              `This order total (₹${state.pendingOrderTotal ?? ">2000"}) exceeds ₹2,000. Explicitly warn the user and request a second confirmation before placing the order.`
            );
          }

          // Bind strictly to the trusted server-issued confirmationId & high-value flag
          args.confirmationId = state.pendingConfirmationId;
          args.highValueConfirmed = state.pendingHighValueConfirm
            ? state.highValueConfirmPrompted && options.userExplicitlyConfirmed
            : false;
        }

        // ===== EXECUTE REAL MCP TOOL CALL OVER STREAMABLE HTTP =====
        try {
          const result = await client.callTool({
            name: mcpTool.name,
            arguments: args,
          });

          const textBlock = (result.content as Array<{ type: string; text?: string }>)?.find(
            (c) => c.type === "text" && typeof c.text === "string"
          );
          let payload: unknown = result.structuredContent;
          if (payload === undefined && textBlock?.text) {
            try {
              payload = JSON.parse(textBlock.text);
            } catch {
              payload = { text: textBlock.text };
            }
          }

          const isError = Boolean(result.isError);
          const durationMs = Date.now() - start;

          // Update structured Genie state from real server responses
          if (!isError && payload && typeof payload === "object") {
            const p = payload as Record<string, any>;
            if (mcpTool.name === "search_restaurants" && Array.isArray(p.restaurants)) {
              const collected: GenieState["lastSuggestedDishes"] = [];
              for (const r of p.restaurants) {
                if (!r?.id || !Array.isArray(r.topDishes)) continue;
                for (const d of r.topDishes) {
                  if (collected.length >= 10) break;
                  if (d?.id && d?.name && typeof d.price === "number") {
                    collected.push({
                      id: String(d.id),
                      name: String(d.name),
                      restaurantId: String(r.id),
                      restaurantName: String(r.name ?? r.id),
                      price: d.price,
                    });
                  }
                }
                if (collected.length >= 10) break;
              }
              if (collected.length > 0) {
                state.lastSuggestedDishes = collected;
                state.activeRestaurantId = collected[0]!.restaurantId;
                state.activeRestaurantName = collected[0]!.restaurantName;
              }
            }
            if (mcpTool.name === "get_menu" && p.restaurant?.id) {
              state.activeRestaurantId = p.restaurant.id;
              state.activeRestaurantName = p.restaurant.name ?? null;
              if (Array.isArray(p.dishes)) {
                const safeDishes = p.dishes
                  .filter((d: any) => d?.id && d?.name && d.isSafeForUser !== false && typeof d.price === "number")
                  .slice(0, 10)
                  .map((d: any) => ({
                    id: String(d.id),
                    name: String(d.name),
                    restaurantId: String(p.restaurant.id),
                    restaurantName: String(p.restaurant.name ?? p.restaurant.id),
                    price: d.price,
                  }));
                if (safeDishes.length > 0) {
                  state.lastSuggestedDishes = safeDishes;
                }
              }
            }
            if (mcpTool.name === "add_to_cart") {
              if (p.restaurant?.id) {
                state.activeRestaurantId = p.restaurant.id;
                state.activeRestaurantName = p.restaurant.name ?? null;
              }
              if (typeof args.dishId === "string") {
                state.lastAddedDishId = args.dishId;
                const matched = Array.isArray(p.items)
                  ? p.items.find((i: any) => i.dishId === args.dishId)
                  : null;
                if (matched?.name) state.lastAddedDishName = matched.name;
                if (!state.selectedDishIds.includes(args.dishId)) {
                  state.selectedDishIds = [...state.selectedDishIds, args.dishId];
                }
              }
              // Any cart change invalidates prior pending confirmation state
              state.pendingConfirmationId = null;
              state.pendingOrderTotal = null;
              state.pendingHighValueConfirm = false;
              state.highValueConfirmPrompted = false;
            }
            if (mcpTool.name === "preview_order" && p.confirmationId) {
              previewCalledThisTurn.value = true;
              state.pendingConfirmationId = p.confirmationId;
              state.pendingOrderTotal = p.pricing?.total ?? null;
              state.pendingHighValueConfirm = Boolean(
                p.highValueRequiresExtraConfirm
              );
              // Mark high-value prompt as shown ONLY once assistant turn finishes
              state.highValueConfirmPrompted = false;
            }
            if (mcpTool.name === "place_order" && p.id) {
              state.lastOrderId = p.id;
              state.pendingConfirmationId = null;
              state.pendingOrderTotal = null;
              state.pendingHighValueConfirm = false;
              state.highValueConfirmPrompted = false;
              state.selectedDishIds = [];
            }
          }

          const trace: ToolExecutionTrace = {
            toolCallId,
            toolName: mcpTool.name,
            inputSummary: summarizeInput(args),
            status: isError ? "error" : "success",
            resultSummary: summarizeResult(mcpTool.name, payload, isError),
            durationMs,
            isError,
          };
          traces.push(trace);
          options.onToolTrace?.(trace);

          return payload ?? { ok: !isError };
        } catch (err) {
          const msg =
            err instanceof Error ? redactSensitiveText(err.message) : "MCP tool call failed";
          const trace: ToolExecutionTrace = {
            toolCallId,
            toolName: mcpTool.name,
            inputSummary: summarizeInput(args),
            status: "error",
            resultSummary: msg,
            durationMs: Date.now() - start,
            isError: true,
          };
          traces.push(trace);
          options.onToolTrace?.(trace);
          return { error: { code: "MCP_TRANSPORT_ERROR", message: msg } };
        }
      },
    });
  }

  return {
    tools: aiTools,
    discoveredToolNames,
    traces,
    state,
    close: async () => {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
    },
  };
}

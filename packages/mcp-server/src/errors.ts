import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";

export interface McpSafeErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

const SECRET_HINT_REGEX =
  /(bearer\s+[A-Za-z0-9._-]+|eyJ[A-Za-z0-9_-]{10,}|postgres(?:ql)?:\/\/[^\s]+|AIza[0-9A-Za-z_-]{20,})/gi;

export function redactSensitiveText(input: string): string {
  return input.replace(SECRET_HINT_REGEX, "[REDACTED]");
}

/**
 * Formats successful tool output into an MCP-compliant CallToolResult.
 */
export function toToolSuccess(data: unknown): CallToolResult {
  const isPlainObject =
    typeof data === "object" && data !== null && !Array.isArray(data);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data),
      },
    ],
    ...(isPlainObject
      ? { structuredContent: data as Record<string, unknown> }
      : {}),
  };
}

/**
 * Converts any thrown error into a safe, structured MCP tool error response
 * without leaking stack traces, connection strings, JWTs, or API keys.
 */
export function toSafeToolError(err: unknown): CallToolResult {
  let payload: McpSafeErrorPayload;

  if (err instanceof ZodError) {
    payload = {
      code: "VALIDATION_ERROR",
      message: "Invalid tool arguments.",
      details: err.issues.map((i) => ({
        path: i.path.join("."),
        message: redactSensitiveText(i.message),
      })),
    };
  } else if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    "message" in err &&
    "statusCode" in err &&
    typeof (err as { statusCode: unknown }).statusCode === "number" &&
    (err as { statusCode: number }).statusCode < 500
  ) {
    // Domain AppError from @twiggy/api commerce services
    const domainErr = err as {
      code: string;
      message: string;
      details?: unknown;
    };
    payload = {
      code: String(domainErr.code),
      message: redactSensitiveText(String(domainErr.message)),
      ...(domainErr.details !== undefined ? { details: domainErr.details } : {}),
    };
  } else {
    payload = {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred while executing the tool.",
    };
  }

  // Per MCP spec (and to avoid @modelcontextprotocol/sdk@1.32.3 client validator bug
  // which validates structuredContent even when isError=true), omit structuredContent
  // on error results and carry the structured JSON error payload inside text content.
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: payload }),
      },
    ],
  };
}

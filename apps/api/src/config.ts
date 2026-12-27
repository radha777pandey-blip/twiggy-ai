import { z } from "zod";
import { COMMERCE_CONSTANTS } from "@twiggy/shared";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().min(1).default("0.0.0.0"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  DATABASE_URL: z.string().min(1).optional(),
  DIRECT_URL: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().min(2).default("7d"),
  EVAL_TOKEN_EXPIRES_IN: z.string().min(2).default("24h"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  EVAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(30)
    .max(3600)
    .default(COMMERCE_CONSTANTS.ORDER_CONFIRMATION_TTL_SECONDS),
  ENFORCE_OPEN_HOURS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  SIMULATOR_STEP_INTERVAL_MS: z.coerce.number().int().min(0).default(0),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.5-flash-lite"),
  MCP_INTERNAL_URL: z.string().url().optional(),
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  databaseUrl?: string;
  directUrl?: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  evalTokenExpiresIn: string;
  corsOrigins: string[];
  rateLimitMax: number;
  rateLimitWindowMs: number;
  evalRateLimitMax: number;
  orderConfirmationTtlSeconds: number;
  enforceOpenHours: boolean;
  simulatorStepIntervalMs: number;
  googleApiKey?: string;
  geminiModel: string;
  mcpInternalUrl?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const d = parsed.data;
  if (d.NODE_ENV === "production" && !d.DATABASE_URL) {
    throw new Error("DATABASE_URL is required in production.");
  }
  return {
    nodeEnv: d.NODE_ENV,
    port: d.PORT,
    host: d.HOST,
    logLevel: d.LOG_LEVEL,
    databaseUrl: d.DATABASE_URL,
    directUrl: d.DIRECT_URL,
    jwtSecret: d.JWT_SECRET,
    jwtExpiresIn: d.JWT_EXPIRES_IN,
    evalTokenExpiresIn: d.EVAL_TOKEN_EXPIRES_IN,
    corsOrigins: d.CORS_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    rateLimitMax: d.RATE_LIMIT_MAX,
    rateLimitWindowMs: d.RATE_LIMIT_WINDOW_MS,
    evalRateLimitMax: d.EVAL_RATE_LIMIT_MAX,
    orderConfirmationTtlSeconds: d.ORDER_CONFIRMATION_TTL_SECONDS,
    enforceOpenHours: d.ENFORCE_OPEN_HOURS,
    simulatorStepIntervalMs: d.SIMULATOR_STEP_INTERVAL_MS,
    googleApiKey: d.GOOGLE_GENERATIVE_AI_API_KEY || undefined,
    geminiModel: d.GEMINI_MODEL,
    mcpInternalUrl: d.MCP_INTERNAL_URL || undefined,
  };
}

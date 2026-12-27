/**
 * Bounded exponential-backoff retry helper strictly for IDEMPOTENT database
 * read operations encountering transient pooler/network errors.
 *
 * NEVER wrap non-idempotent mutations (such as placeOrder or signup) in this helper.
 */
const TRANSIENT_PRISMA_CODES = new Set(["P1001", "P1002", "P1008", "P1017"]);
const TRANSIENT_MESSAGE_REGEX =
  /(can't reach database server|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|connection closed|server has closed the connection)/i;

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && TRANSIENT_PRISMA_CODES.has(code)) {
    return true;
  }
  const msg = (err as { message?: unknown }).message;
  return typeof msg === "string" && TRANSIENT_MESSAGE_REGEX.test(msg);
}

export async function withTransientDbRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 200;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts || !isTransientDbError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 100);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastErr;
}

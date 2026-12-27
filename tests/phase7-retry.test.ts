import { describe, expect, it } from "vitest";
import { isTransientDbError, withTransientDbRetry } from "@twiggy/database";

describe("Phase 7 — Database transient retry helper", () => {
  it("retries transient connection failures up to maxAttempts and succeeds", async () => {
    let attempts = 0;
    const result = await withTransientDbRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error("Can't reach database server") as Error & { code: string };
          err.code = "P1001";
          throw err;
        }
        return "ok";
      },
      { maxAttempts: 3, baseDelayMs: 5 }
    );
    expect(result).toBe("ok");
    expect(attempts).toBe(3);
  });

  it("never retries permanent domain or unique-conflict errors", async () => {
    let attempts = 0;
    await expect(
      withTransientDbRetry(
        async () => {
          attempts += 1;
          const err = new Error("Unique constraint failed") as Error & { code: string };
          err.code = "P2002";
          throw err;
        },
        { maxAttempts: 3, baseDelayMs: 5 }
      )
    ).rejects.toThrow("Unique constraint failed");
    expect(attempts).toBe(1);
    expect(isTransientDbError({ code: "P2002", message: "Unique" })).toBe(false);
    expect(isTransientDbError({ code: "P1017", message: "closed" })).toBe(true);
  });
});

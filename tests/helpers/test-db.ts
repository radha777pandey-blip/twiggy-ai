/**
 * Shared safety guard ensuring integration tests ONLY ever execute against a
 * separate TEST_DATABASE_URL — never against DATABASE_URL or DIRECT_URL.
 */
import "dotenv/config";

interface DbFingerprint {
  host: string;
  db: string;
  projectRef: string;
}

function getFingerprint(raw: string): DbFingerprint {
  const url = new URL(raw);
  // Supabase pooler usernames follow "postgres.<PROJECT_REF>"
  const projectRef = url.username.includes(".")
    ? url.username.split(".").slice(1).join(".")
    : url.hostname;
  return {
    host: url.hostname.toLowerCase(),
    db: url.pathname.replace(/^\//, "").toLowerCase(),
    projectRef: projectRef.toLowerCase(),
  };
}

function isSameTarget(a: DbFingerprint, b: DbFingerprint): boolean {
  return a.projectRef === b.projectRef && a.db === b.db;
}

/**
 * Validates TEST_DATABASE_URL if present:
 * - Throws immediately if TEST_DATABASE_URL matches DATABASE_URL or DIRECT_URL
 *   (including pooler vs direct connections to the same Supabase project).
 * - Returns undefined only when TEST_DATABASE_URL is not configured.
 */
export function resolveSafeTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const testUrl = env.TEST_DATABASE_URL?.trim();
  if (!testUrl) return undefined;

  const testFp = getFingerprint(testUrl);

  for (const key of ["DATABASE_URL", "DIRECT_URL"] as const) {
    const mainRaw = env[key]?.trim();
    if (!mainRaw) continue;
    if (testUrl === mainRaw || isSameTarget(testFp, getFingerprint(mainRaw))) {
      throw new Error(
        `SAFETY BLOCK: TEST_DATABASE_URL points to the same database instance as ${key} (projectRef="${testFp.projectRef}", db="${testFp.db}"). Integration tests refuse to run against the main database.`
      );
    }
  }

  return testUrl;
}

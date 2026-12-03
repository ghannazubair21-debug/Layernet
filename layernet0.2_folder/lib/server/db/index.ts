import "server-only";
import { DatabaseUnavailableError, type Database } from "./database";
import { isHostedDeployment, getPostgresDatabase } from "./postgres";

export type DatabaseMode = "embedded" | "postgres" | "unavailable";

/**
 * Which database this server uses:
 *   - hosted deployment: Postgres via LAYERNET_DATABASE_URL, or unavailable (fail closed, 503);
 *   - local with LAYERNET_DATABASE_URL or DATABASE_URL: that Postgres database;
 *   - local without either: the embedded PGlite database under .data/ (no internet needed).
 */
export function databaseMode(env: Readonly<Record<string, string | undefined>> = process.env): DatabaseMode {
  if (isHostedDeployment(env)) return env.LAYERNET_DATABASE_URL ? "postgres" : "unavailable";
  if (env.LAYERNET_DATABASE_URL || env.DATABASE_URL) return "postgres";
  return "embedded";
}

let override: Database | null = null;

/** Test hook: route every request to the given database (e.g. an in-memory PGlite). */
export function setDatabaseForTests(db: Database | null): void {
  override = db;
}

/** Resolves the database for one request. Throws DatabaseUnavailableError when none can be used. */
export async function getDatabase(): Promise<Database> {
  if (override) return override;
  const mode = databaseMode();
  if (mode === "unavailable") throw new DatabaseUnavailableError("LAYERNET_DATABASE_URL is not set for this deployment.");
  if (mode === "postgres") return getPostgresDatabase();
  try {
    // Loaded on demand so hosted deployments never bundle-load the embedded engine.
    const { openEmbeddedDatabase, wrapPglite } = await import("./embedded");
    return wrapPglite(await openEmbeddedDatabase());
  } catch (error) {
    console.error(`[layernet:db] embedded database could not be opened (${error instanceof Error ? error.name : "unknown"}).`);
    throw new DatabaseUnavailableError("The local database could not be opened.");
  }
}

/**
 * Minimal database boundary used by the repositories (same interface as the
 * main project's lib/server/db/database.ts). Two adapters implement it:
 *   - embedded.ts: PGlite, a real PostgreSQL engine running inside Node and
 *     stored on disk under .data/ — used for the local, offline demonstration;
 *   - postgres.ts: Neon serverless Postgres — used for a hosted deployment.
 * Both run the same SQL migrations from db/migrations.
 */
export type Row = Record<string, unknown>;

export interface Database {
  /** One parameterised statement ($1, $2, …). Never interpolate values into `text`. */
  query<T extends Row = Row>(text: string, params?: readonly unknown[]): Promise<{ rows: T[] }>;
  /** One or more statements without parameters (migrations only). */
  exec(sql: string): Promise<void>;
  /** Runs fn inside BEGIN/COMMIT, rolling back if it throws. Nested calls reuse the outer transaction. */
  transaction<T>(fn: (tx: Database) => Promise<T>): Promise<T>;
}

/** Thrown when the database is not configured or cannot be reached; callers fail closed (503). */
export class DatabaseUnavailableError extends Error {
  constructor(message = "Database is not configured.") {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

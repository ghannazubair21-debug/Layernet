import { Pool, type PoolClient } from "@neondatabase/serverless";
import { DatabaseUnavailableError, type Database, type Row } from "./database";

/**
 * Hosted Postgres (Neon) adapter, adapted from the main project's
 * lib/server/db/neon.ts. Used when a connection string is configured.
 *
 * A hosted deployment (VERCEL_ENV production/preview) reads only
 * LAYERNET_DATABASE_URL and refuses the Neon owner login, so requests never run
 * with owner privileges. Locally, DATABASE_URL may also be used.
 */
const OWNER_LOGINS = new Set(["neondb_owner"]);

let pool: Pool | null = null;

export function isHostedDeployment(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.VERCEL === "1" || env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development";
}

export function resolveDatabaseUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const hosted = isHostedDeployment(env);
  const connectionString = hosted ? env.LAYERNET_DATABASE_URL : env.LAYERNET_DATABASE_URL || env.DATABASE_URL;
  if (!connectionString) {
    throw new DatabaseUnavailableError(hosted ? "LAYERNET_DATABASE_URL is not set for this deployment." : "DATABASE_URL is not set.");
  }
  if (hosted) {
    let login: string;
    try {
      login = decodeURIComponent(new URL(connectionString).username);
    } catch {
      throw new DatabaseUnavailableError("LAYERNET_DATABASE_URL is not a valid connection string.");
    }
    if (!login || OWNER_LOGINS.has(login)) {
      throw new DatabaseUnavailableError("LAYERNET_DATABASE_URL must use a restricted runtime login, not the owner.");
    }
  }
  return connectionString;
}

function getPool(): Pool {
  if (pool) return pool;
  pool = new Pool({ connectionString: resolveDatabaseUrl(), max: 5 });
  // Idle connections can fail in the background (e.g. a suspended Free-plan compute). Log the code only:
  // driver messages can echo connection details.
  pool.on("error", (error: unknown) => {
    const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "none";
    console.error(`[layernet:db] idle database connection error (code ${code}); the connection was discarded.`);
  });
  return pool;
}

function clientDatabase(client: PoolClient): Database {
  const db: Database = {
    async query<T extends Row = Row>(text: string, params: readonly unknown[] = []) {
      const result = await client.query(text, [...params]);
      return { rows: result.rows as T[] };
    },
    async exec(sql: string) {
      await client.query(sql);
    },
    transaction: (fn) => fn(db),
  };
  return db;
}

export function getPostgresDatabase(): Database {
  return {
    async query<T extends Row = Row>(text: string, params: readonly unknown[] = []) {
      const result = await getPool().query(text, [...params]);
      return { rows: result.rows as T[] };
    },
    async exec(sql: string) {
      await getPool().query(sql);
    },
    async transaction(fn) {
      const client = await getPool().connect();
      try {
        await client.query("BEGIN");
        const result = await fn(clientDatabase(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

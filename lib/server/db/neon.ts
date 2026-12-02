import { neonConfig, Pool, type PoolClient } from "@neondatabase/serverless";
import { DatabaseUnavailableError, type Database, type Row } from "./database";

/**
 * Neon Postgres adapter. The pool is created lazily on first use so that
 * importing this module never needs DATABASE_URL (next build evaluates
 * modules without runtime secrets). Uses the WebSocket Pool rather than the
 * HTTP driver because repositories need interactive transactions.
 */
let pool: Pool | null = null;

/** The Neon integration's default owner login; a deployment must never serve requests as it. */
const OWNER_LOGINS = new Set(["neondb_owner"]);

/**
 * The connection string request handlers use.
 *
 * On Vercel (Production and Preview) the Neon integration manages
 * DATABASE_URL and points it at the owner login, so deployments read only
 * LAYERNET_DATABASE_URL, which must hold the restricted runtime login. There
 * is no fallback: a deployment without it, or with an owner login in it,
 * fails closed (503) instead of running with owner privileges. Local
 * development and tests keep using DATABASE_URL.
 */
export function resolveDatabaseUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const deployed = env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";
  const connectionString = deployed ? env.LAYERNET_DATABASE_URL : env.LAYERNET_DATABASE_URL || env.DATABASE_URL;
  if (!connectionString) {
    throw new DatabaseUnavailableError(deployed ? "LAYERNET_DATABASE_URL is not set for this deployment." : "DATABASE_URL is not set.");
  }
  if (deployed) {
    let login: string;
    try {
      login = decodeURIComponent(new URL(connectionString).username);
    } catch {
      throw new DatabaseUnavailableError("LAYERNET_DATABASE_URL is not a valid connection string.");
    }
    if (!login || OWNER_LOGINS.has(login)) {
      throw new DatabaseUnavailableError("LAYERNET_DATABASE_URL must use the restricted runtime login, not the owner.");
    }
  }
  return connectionString;
}

/**
 * Signed-in browser tests only: routes the driver through a local bridge to a
 * throwaway Postgres (scripts/e2e). Returns null unless LAYERNET_E2E_DB_PROXY
 * is set. If it is set, every condition below must hold or the connection is
 * refused, so a stray flag can never redirect real traffic.
 */
export function resolveLocalTestProxy(connectionString: string, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const proxy = env.LAYERNET_E2E_DB_PROXY;
  if (!proxy) return null;
  let target: URL | null = null;
  try {
    target = new URL(connectionString);
  } catch {
    // Refused below.
  }
  const allowed =
    env.NODE_ENV === "development" &&
    !env.VERCEL &&
    !env.VERCEL_ENV &&
    /^127\.0\.0\.1:\d{1,5}$/.test(proxy) &&
    target?.hostname === "127.0.0.1" &&
    target.pathname === "/layernet_e2e" &&
    // Connection-string options can override the host, so none are accepted.
    target.search === "";
  if (!allowed) {
    throw new DatabaseUnavailableError("LAYERNET_E2E_DB_PROXY is only allowed for the local signed-in test database.");
  }
  return proxy;
}

function getPool(): Pool {
  if (pool) return pool;
  const connectionString = resolveDatabaseUrl();
  const testProxy = resolveLocalTestProxy(connectionString);
  if (testProxy) {
    neonConfig.wsProxy = () => testProxy;
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineConnect = false;
  }
  pool = new Pool({ connectionString, max: 5 });
  // An idle pooled connection can fail in the background (for example when a
  // Free-plan Neon compute suspends). The pool reports that as an "error"
  // event; without a listener Node treats it as unhandled and can crash the
  // process. The pool discards the broken connection itself, so log and go on.
  pool.on("error", logIdleConnectionError);
  return pool;
}

/** Logs only the error's name and code: driver messages can echo connection details. */
export function logIdleConnectionError(error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "none";
  console.error(`[layernet:db] idle database connection error (${name}, code ${code}); the connection was discarded.`);
}

/** Test hook: forget the cached pool so the next call builds a new one. */
export function resetDatabasePoolForTests(): void {
  pool = null;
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
    // Already inside a transaction: run in the same one.
    transaction: (fn) => fn(db),
  };
  return db;
}

export function getDatabase(): Database {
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

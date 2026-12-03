import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Database, Row } from "./database";
import { applyMigrations, loadMigrations } from "./migrator.mjs";

/**
 * Embedded PostgreSQL (PGlite) for local use. The data directory defaults to
 * `.data/pglite` inside this folder, so records survive restarts and page
 * reloads without any external service, account or internet connection.
 *
 * PGlite allows one open instance per data directory, so the instance is kept
 * on globalThis: hot reloads in development reuse it instead of opening the
 * directory twice.
 */
const globalStore = globalThis as typeof globalThis & { __layernetEmbedded?: Map<string, Promise<PGlite>> };

export function embeddedDataDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return env.LAYERNET_PGLITE_DIR?.trim() || join(process.cwd(), ".data", "pglite");
}

export function migrationsDir(): string {
  return join(process.cwd(), "db", "migrations");
}

/** Wraps a PGlite instance (or one of its transactions) in the shared Database interface. */
export function wrapPglite(pg: PGlite | Transaction): Database {
  const db: Database = {
    async query<T extends Row = Row>(text: string, params: readonly unknown[] = []) {
      const result = await pg.query<T>(text, [...params]);
      return { rows: result.rows };
    },
    async exec(sql: string) {
      await pg.exec(sql);
    },
    transaction: "transaction" in pg
      ? (fn) => pg.transaction((tx) => fn(wrapPglite(tx)))
      : (fn) => fn(db),
  };
  return db;
}

/** Opens (once per process) the embedded database and applies pending migrations. */
export function openEmbeddedDatabase(dataDir: string = embeddedDataDir()): Promise<PGlite> {
  globalStore.__layernetEmbedded ??= new Map();
  const existing = globalStore.__layernetEmbedded.get(dataDir);
  if (existing) return existing;
  const opening = (async () => {
    await mkdir(dataDir, { recursive: true });
    const pg = await PGlite.create(dataDir);
    await applyMigrations(wrapPglite(pg), await loadMigrations(migrationsDir()));
    return pg;
  })();
  // A failed open must not be cached forever: the next request retries.
  opening.catch(() => globalStore.__layernetEmbedded?.delete(dataDir));
  globalStore.__layernetEmbedded.set(dataDir, opening);
  return opening;
}

/** In-memory instance for automated tests: same migrations, nothing written to disk. */
export async function createInMemoryDatabase(): Promise<{ db: Database; close: () => Promise<void> }> {
  const pg = await PGlite.create();
  await applyMigrations(wrapPglite(pg), await loadMigrations(migrationsDir()));
  return { db: wrapPglite(pg), close: () => pg.close() };
}

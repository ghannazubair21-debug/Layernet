// @vitest-environment node
// Runs the app's real database adapter against a throwaway Postgres.
// Opt-in: npm run e2e:db-check (needs Docker). Not part of the normal suites.
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDatabase, resetDatabasePoolForTests } from "../../lib/server/db/neon";
import { startTestDatabase, withClient } from "../../scripts/e2e/test-database.mjs";

let started: Awaited<ReturnType<typeof startTestDatabase>> | undefined;

function running() {
  if (!started) throw new Error("The test database is not running.");
  return started;
}

beforeAll(async () => {
  started = await startTestDatabase();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("LAYERNET_DATABASE_URL", started.runtimeUrl);
  vi.stubEnv("LAYERNET_E2E_DB_PROXY", started.proxy);
  resetDatabasePoolForTests();
}, 180_000);

afterAll(async () => {
  resetDatabasePoolForTests();
  await started?.stop();
}, 60_000);

async function errorCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "no error";
  } catch (error) {
    return (error as { code?: string }).code ?? (error as Error).name;
  }
}

describe("throwaway database through the app's adapter", () => {
  it("connects as the restricted login to the local database", async () => {
    const { rows } = await getDatabase().query(
      "SELECT current_user::text AS login, current_database()::text AS db, rolsuper AS superuser, current_setting('server_version_num')::int / 10000 AS major FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows).toEqual([{ login: "layernet_runtime", db: "layernet_e2e", superuser: false, major: 18 }]);
  });

  it("applied every migration", async () => {
    await withClient(running().ownerUrl, async (client) => {
      const { rows } = await client.query("SELECT id FROM schema_migrations ORDER BY id");
      const files = readdirSync("db/migrations").filter((name) => name.endsWith(".sql")).map((name) => name.replace(/\.sql$/, "")).sort();
      expect(files.length).toBeGreaterThan(0);
      expect(rows.map((row) => row.id)).toEqual(files);
    });
  });

  it("commits and rolls back interactive transactions", async () => {
    const db = getDatabase();
    const kept = randomUUID();
    const dropped = randomUUID();
    const insert = "INSERT INTO workspaces (id, name) VALUES ($1, $2)";
    await db.transaction((tx) => tx.query(insert, [kept, "kept"]));
    await expect(db.transaction(async (tx) => {
      await tx.query(insert, [dropped, "dropped"]);
      throw new Error("stop");
    })).rejects.toThrow("stop");
    const { rows } = await db.query("SELECT id::text AS id FROM workspaces WHERE id = ANY($1::uuid[])", [[kept, dropped]]);
    expect(rows).toEqual([{ id: kept }]);
  });

  it("handles concurrent queries", async () => {
    const numbers = Array.from({ length: 30 }, (_, n) => n);
    const results = await Promise.all(numbers.map((n) => getDatabase().query("SELECT $1::int AS n", [n])));
    expect(results.map((result) => result.rows[0].n)).toEqual(numbers);
  });

  it.each([
    ["disable triggers", "ALTER TABLE transaction_facts DISABLE TRIGGER ALL"],
    ["truncate audit events", "TRUNCATE audit_events"],
    ["update facts", "UPDATE transaction_facts SET amount = 0"],
    ["delete facts", "DELETE FROM transaction_facts"],
    ["rewrite migrations", "DELETE FROM schema_migrations"],
    ["create tables", "CREATE TABLE intruder (id int)"],
  ])("denies the restricted login: %s", async (_name, sql) => {
    expect(await errorCode(getDatabase().query(sql))).toBe("42501");
  });

  it("the bridge refuses requests that carry a browser Origin", async () => {
    const [host, port] = running().proxy.split(":");
    const status = await new Promise<number | string>((resolve, reject) => {
      const req = request({
        host,
        port,
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          Origin: "https://example.invalid",
        },
      });
      req.on("response", (res) => resolve(res.statusCode ?? "none"));
      req.on("upgrade", (_res, socket) => {
        socket.destroy();
        resolve("upgraded");
      });
      req.on("error", reject);
      req.end();
    });
    expect(status).toBe(401);
  });
});

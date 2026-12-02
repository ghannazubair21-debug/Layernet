// @ts-check
/**
 * Throwaway Postgres for signed-in browser tests: one Docker container bound
 * to 127.0.0.1, data in memory only, random passwords that are never printed
 * or written to disk. Nothing here reads .env files or any cloud credential.
 *
 * Runs the real migrations as the owner, then creates the same restricted
 * login shape the deployment uses (member of layernet_app, owns nothing).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { neonConfig, Pool } from "@neondatabase/serverless";
import { applyMigrations, loadMigrations } from "../../lib/server/db/migrator.mjs";
import { startPgBridge } from "./pg-bridge.mjs";

const CONTAINER = "layernet-e2e-pg";
const LABEL = "layernet.e2e=1";
const IMAGE = "postgres:18-alpine";
export const DATABASE_NAME = "layernet_e2e";

/**
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 */
function docker(args, env = {}) {
  return execFileSync("docker", args, { encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Removes only a container this script created (name and label must both match). */
function removeOwnContainer() {
  const id = docker(["ps", "-aq", "--filter", `name=^${CONTAINER}$`, "--filter", `label=${LABEL}`]);
  if (id) docker(["rm", "-f", id]);
}

const secret = () => randomBytes(24).toString("hex");

/** @returns {Promise<{ ownerUrl: string; runtimeUrl: string; proxy: string; stop: () => Promise<void> }>} */
export async function startTestDatabase() {
  removeOwnContainer();
  const ownerPassword = secret();
  const runtimePassword = secret();
  docker([
    "run", "-d", "--rm", "--name", CONTAINER, "--label", LABEL,
    "-p", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql",
    "-e", "POSTGRES_PASSWORD", "-e", `POSTGRES_DB=${DATABASE_NAME}`, IMAGE,
  ], { POSTGRES_PASSWORD: ownerPassword });

  /** @type {{ port: number; close: () => Promise<void> } | undefined} */
  let bridge;
  const stop = async () => {
    await bridge?.close();
    removeOwnContainer();
  };
  try {
    const pgPort = Number(docker(["port", CONTAINER, "5432/tcp"]).split("\n")[0].split(":").pop());
    await waitForServer();
    bridge = await startPgBridge({ listenPort: 0, targetPort: pgPort });
    const proxy = `127.0.0.1:${bridge.port}`;
    /**
     * @param {string} user
     * @param {string} password
     */
    const url = (user, password) => `postgresql://${user}:${password}@127.0.0.1:${pgPort}/${DATABASE_NAME}`;
    const ownerUrl = url("postgres", ownerPassword);

    neonConfig.wsProxy = () => proxy;
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineConnect = false;
    await withClient(ownerUrl, async (client) => {
      /** @type {import("../../lib/server/db/migrator.mjs").MigrationExecutor} */
      const executor = {
        async exec(sql) {
          await client.query(sql);
        },
        async query(sql, params = []) {
          return { rows: (await client.query(sql, params)).rows };
        },
        async transaction(fn) {
          await client.query("BEGIN");
          try {
            const result = await fn(executor);
            await client.query("COMMIT");
            return result;
          } catch (error) {
            await client.query("ROLLBACK").catch(() => undefined);
            throw error;
          }
        },
      };
      await applyMigrations(executor, await loadMigrations(fileURLToPath(new URL("../../db/migrations/", import.meta.url))));
      // Hex password, so the literal needs no escaping.
      await client.query(`CREATE ROLE layernet_runtime LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20 PASSWORD '${runtimePassword}'`);
      await client.query("GRANT layernet_app TO layernet_runtime");
    });
    return { ownerUrl, runtimeUrl: url("layernet_runtime", runtimePassword), proxy, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The image restarts Postgres once during init; only the final server listens on TCP. */
async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      docker(["exec", CONTAINER, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", DATABASE_NAME]);
      return;
    } catch {
      await new Promise((done) => setTimeout(done, 500));
    }
  }
  throw new Error("The test database did not become ready.");
}

/**
 * @param {string} connectionString
 * @param {(client: import("@neondatabase/serverless").PoolClient) => Promise<void>} fn
 */
export async function withClient(connectionString, fn) {
  const pool = new Pool({ connectionString, max: 1 });
  pool.on("error", () => undefined);
  try {
    const client = await pool.connect();
    try {
      await fn(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

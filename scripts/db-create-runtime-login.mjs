/**
 * Creates the application's login role `layernet_runtime` as a member of the
 * least-privilege group role `layernet_app` (migration 0004), and writes its
 * connection string to `.env.runtime.local` (git-ignored). The password is
 * generated here and never printed.
 *
 * This creates a database credential, so it only runs with --confirm and only
 * by the project owner's decision. It refuses to touch an existing role or an
 * existing output file (no silent rotation or overwrite).
 *
 * Usage: node --env-file=.env.local scripts/db-create-runtime-login.mjs --confirm
 * Needs DATABASE_URL_UNPOOLED (owner, for CREATE ROLE) and DATABASE_URL (pooled host to reuse).
 */
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";

const ROLE = "layernet_runtime";
const OUTPUT = ".env.runtime.local";

if (!process.argv.includes("--confirm")) {
  console.error(`Refusing to run without --confirm: this creates the database login "${ROLE}".`);
  process.exit(2);
}
const ownerUrl = process.env.DATABASE_URL_UNPOOLED;
const pooledUrl = process.env.DATABASE_URL;
if (!ownerUrl || !pooledUrl) {
  console.error("DATABASE_URL_UNPOOLED and DATABASE_URL must both be set.");
  process.exit(2);
}
if (existsSync(OUTPUT)) {
  console.error(`${OUTPUT} already exists; not overwriting it.`);
  process.exit(2);
}

const pool = new Pool({ connectionString: ownerUrl });
pool.on("error", (error) => console.error(`[db] idle connection error (${error.name}).`));
try {
  const exists = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [ROLE]);
  if (exists.rows.length > 0) {
    console.error(`Role "${ROLE}" already exists; nothing changed. Rotate its password deliberately in the Neon console.`);
    process.exit(1);
  }
  const group = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'layernet_app'");
  if (group.rows.length === 0) {
    console.error('Role "layernet_app" is missing; run "npm run db:migrate" first.');
    process.exit(1);
  }

  // base64url characters only, so the literal below needs no escaping.
  const password = randomBytes(32).toString("base64url");
  await pool.query("BEGIN");
  await pool.query(
    `CREATE ROLE ${ROLE} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
     CONNECTION LIMIT 20 PASSWORD '${password}'`,
  );
  await pool.query(`GRANT layernet_app TO ${ROLE}`);
  await pool.query("COMMIT");

  const url = new URL(pooledUrl);
  url.username = ROLE;
  url.password = password;
  writeFileSync(
    OUTPUT,
    `# Runtime (least-privilege) connection for LayerNet. Do not commit.\n# Use as DATABASE_URL for the app; keep DATABASE_URL_UNPOOLED (owner) for migrations only.\nDATABASE_URL_RUNTIME=${url.toString()}\n`,
    { mode: 0o600, flag: "wx" },
  );
  console.log(`Created role "${ROLE}" (member of layernet_app) on ${url.host}.`);
  console.log(`Its connection string is in ${OUTPUT} (not printed).`);
} catch (error) {
  await pool.query("ROLLBACK").catch(() => undefined);
  console.error(`Failed (${error?.code ?? error?.name ?? "unknown"}); nothing was created.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}

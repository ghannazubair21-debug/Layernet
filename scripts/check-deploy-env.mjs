// Checks that a deployment's environment is ready to serve LayerNet with the
// restricted database login. Read-only: it never changes Vercel or the
// database, and never prints a secret value (only names, logins, host names,
// lengths and yes/no comparisons).
//
// Usage (see docs/architecture/DEPLOYMENT.md):
//   vercel env pull <file outside the repo> --environment=production --yes
//   node scripts/check-deploy-env.mjs <that file> [--compare .env.local] [--connect]
//   (then delete the pulled file)
//
//   --compare <file>  also report whether LAYERNET_PSEUDONYM_KEY matches that file's
//                     (it must: both environments write to the same database)
//   --connect         connect with LAYERNET_DATABASE_URL and check the login's privileges
//
// Exit code 0 when nothing blocks, 1 otherwise.
import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";

const OWNER_LOGINS = new Set(["neondb_owner"]);
const MIN_PSEUDONYM_KEY_LENGTH = 32; // lib/server/transactions/ingest.ts

function parseEnvFile(path) {
  const env = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (/^".*"$/.test(value)) value = value.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"');
    else if (/^'.*'$/.test(value)) value = value.slice(1, -1);
    env[match[1]] = value;
  }
  return env;
}

function describeUrl(value) {
  try {
    const url = new URL(value);
    return { login: decodeURIComponent(url.username), host: url.hostname, endpoint: url.hostname.split(".")[0].replace(/-pooler$/, ""), pooled: url.hostname.includes("-pooler") };
  } catch {
    return null;
  }
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--compare");
const env = file ? parseEnvFile(file) : process.env;

const results = [];
const block = (message) => results.push(["BLOCK", message]);
const warn = (message) => results.push(["WARN ", message]);
const ok = (message) => results.push(["ok   ", message]);

// `vercel env pull` cannot read Secret (sensitive) variables back: it writes the
// same short bracketed placeholder for every one of them. Recognise that and
// report the variable as set-but-unreadable instead of as a broken value.
const valueCounts = new Map();
for (const value of Object.values(env)) if (value) valueCounts.set(value, (valueCounts.get(value) ?? 0) + 1);
const isSecretPlaceholder = (value) => typeof value === "string" && /^[[<].{0,30}[\]>]$/.test(value) && (valueCounts.get(value) ?? 0) >= 2;
const unreadable = new Set();
for (const name of ["LAYERNET_DATABASE_URL", "LAYERNET_PSEUDONYM_KEY"]) {
  if (isSecretPlaceholder(env[name])) {
    unreadable.add(name);
    warn(`${name} is set as a Vercel Secret; a pull cannot read it back, so verify it on the live site (DEPLOYMENT.md step 5).`);
  }
}

// Sign-in
if (env.CLERK_SECRET_KEY && env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
  if (env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.startsWith("pk_test_")) warn("Clerk keys are for a development instance (pk_test_): fine for a private demo, not for public production.");
  else ok("Clerk production keys are set.");
} else block("Clerk keys are missing: protected routes would fail closed (503).");
if (env.LAYERNET_E2E_AUTH_BYPASS) block("LAYERNET_E2E_AUTH_BYPASS is set: remove it (it is ignored in production builds, but must not exist).");

// Database login
const runtime = env.LAYERNET_DATABASE_URL && !unreadable.has("LAYERNET_DATABASE_URL") ? describeUrl(env.LAYERNET_DATABASE_URL) : null;
if (unreadable.has("LAYERNET_DATABASE_URL")) {
  // Reported above.
} else if (!env.LAYERNET_DATABASE_URL) block("LAYERNET_DATABASE_URL is not set: deployments refuse to connect (503).");
else if (!runtime) block("LAYERNET_DATABASE_URL is not a valid connection string.");
else if (!runtime.login || OWNER_LOGINS.has(runtime.login)) block(`LAYERNET_DATABASE_URL uses the owner login (${runtime.login || "none"}): deployments refuse it.`);
else {
  ok(`LAYERNET_DATABASE_URL logs in as ${runtime.login} on ${runtime.endpoint}${runtime.pooled ? " (pooled)" : ""}.`);
  if (!runtime.pooled) warn("LAYERNET_DATABASE_URL is not the pooled endpoint; serverless functions should use the -pooler host.");
  const integration = env.DATABASE_URL ? describeUrl(env.DATABASE_URL) : null;
  if (integration && integration.endpoint !== runtime.endpoint) warn(`LAYERNET_DATABASE_URL (${runtime.endpoint}) and DATABASE_URL (${integration.endpoint}) point at different Neon endpoints.`);
}

// Pseudonymization
const key = unreadable.has("LAYERNET_PSEUDONYM_KEY") ? "" : env.LAYERNET_PSEUDONYM_KEY ?? "";
if (unreadable.has("LAYERNET_PSEUDONYM_KEY")) {
  // Reported above; its length and match cannot be checked from a pull.
} else if (!key) block("LAYERNET_PSEUDONYM_KEY is not set: account and device references would be dropped.");
else if (key.length < MIN_PSEUDONYM_KEY_LENGTH) block(`LAYERNET_PSEUDONYM_KEY is too short (${key.length} < ${MIN_PSEUDONYM_KEY_LENGTH}).`);
else ok(`LAYERNET_PSEUDONYM_KEY is set (${key.length} characters).`);
const compareFile = option("--compare");
if (compareFile && key) {
  const other = Buffer.from(parseEnvFile(compareFile).LAYERNET_PSEUDONYM_KEY ?? "");
  const mine = Buffer.from(key);
  const same = other.length === mine.length && timingSafeEqual(other, mine);
  if (same) ok(`LAYERNET_PSEUDONYM_KEY matches ${compareFile}.`);
  else block(`LAYERNET_PSEUDONYM_KEY differs from ${compareFile}: the same account would get different pseudonyms in the shared database.`);
}

// Request origin
const hosts = (env.LAYERNET_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean);
if (hosts.length === 0) block("LAYERNET_ALLOWED_HOSTS is not set: every browser API request is refused (403).");
else ok(`LAYERNET_ALLOWED_HOSTS: ${hosts.join(", ")}.`);

// Assistant (Phase 4 is not done; it stays off in deployments for now)
if (env.GOOGLE_GENERATIVE_AI_API_KEY) warn("GOOGLE_GENERATIVE_AI_API_KEY is set: the assistant is on (Phase 4, D7: prompts and replies are not stored). Confirm the owner approved it for this environment.");
else ok("Assistant is off (GOOGLE_GENERATIVE_AI_API_KEY not set).");

if (flag("--connect") && runtime && !OWNER_LOGINS.has(runtime.login)) {
  const { Pool } = await import("@neondatabase/serverless");
  const pool = new Pool({ connectionString: env.LAYERNET_DATABASE_URL, max: 1 });
  pool.on("error", (error) => console.error(`Idle connection error (code ${error?.code ?? "none"}).`));
  try {
    const { rows } = await pool.query(`
      SELECT current_user AS login,
             pg_has_role(current_user, 'layernet_app', 'MEMBER') AS in_app_role,
             (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS elevated,
             (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user) AS owned_tables,
             has_table_privilege('public.transaction_facts', 'DELETE') AS can_delete_facts,
             has_table_privilege('public.transaction_facts', 'INSERT') AS can_insert_facts`);
    const r = rows[0];
    const fine = r.in_app_role && !r.elevated && r.owned_tables === 0 && !r.can_delete_facts && r.can_insert_facts;
    (fine ? ok : block)(`Connected as ${r.login}: member of layernet_app ${r.in_app_role}, elevated ${r.elevated}, owns ${r.owned_tables} tables, DELETE on facts ${r.can_delete_facts}, INSERT on facts ${r.can_insert_facts}.`);
  } catch (error) {
    block(`Could not connect with LAYERNET_DATABASE_URL (${error?.code ?? error?.name ?? "error"}).`);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

for (const [level, message] of results) console.log(`${level}  ${message}`);
const blocked = results.some(([level]) => level === "BLOCK");
console.log(blocked ? "\nNot ready: fix every BLOCK line first." : "\nReady: nothing blocks.");
process.exit(blocked ? 1 : 0);

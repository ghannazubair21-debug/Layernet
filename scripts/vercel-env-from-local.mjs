// Copies one value from a local env file into a Vercel environment variable,
// passing it to `vercel env add` on stdin so it is never printed, put on a
// command line, or written anywhere else. Stored as a Vercel Secret.
//
// Usage (see docs/architecture/DEPLOYMENT.md):
//   node scripts/vercel-env-from-local.mjs <SOURCE_NAME> <TARGET_NAME> <production|preview> [--from .env.local] [--force]
//
// Example: put the local runtime login (DATABASE_URL in .env.local) into
// Production as LAYERNET_DATABASE_URL:
//   node scripts/vercel-env-from-local.mjs DATABASE_URL LAYERNET_DATABASE_URL production
//
// This changes the Vercel project. Run it only when the change was approved.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--from");
const [source, target, environment] = positional;
const fromIndex = args.indexOf("--from");
const file = fromIndex >= 0 ? args[fromIndex + 1] : ".env.local";
const NAME = /^[A-Z][A-Z0-9_]*$/;

if (!NAME.test(source ?? "") || !NAME.test(target ?? "") || !["production", "preview"].includes(environment ?? "")) {
  console.error("Usage: node scripts/vercel-env-from-local.mjs <SOURCE_NAME> <TARGET_NAME> <production|preview> [--from .env.local] [--force]");
  process.exit(2);
}

let value;
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
  if (match && match[1] === source) value = match[2].replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
}
if (!value) {
  console.error(`${source} is not set in ${file}.`);
  process.exit(1);
}

const vercelArgs = ["env", "add", target, "--environment", environment, "--sensitive", "--yes", ...(args.includes("--force") ? ["--force"] : [])];
// shell: true lets Windows resolve the vercel .cmd shim; every argument above is a fixed word or matched NAME.
const child = spawn("vercel", vercelArgs, { stdio: ["pipe", "inherit", "inherit"], shell: true });
child.stdin.end(value);
child.on("exit", (code) => {
  console.log(code === 0 ? `Set ${target} in ${environment} from ${source} in ${file} (${value.length} characters; value not shown).` : `vercel env add failed (exit ${code}); nothing else was changed.`);
  process.exit(code ?? 1);
});

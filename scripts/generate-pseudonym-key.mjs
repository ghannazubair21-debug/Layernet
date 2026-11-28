/**
 * Generates LAYERNET_PSEUDONYM_KEY (D4: keyed HMAC for account and device
 * references) and appends it to a local env file. The value is never printed.
 *
 * Safe by construction:
 * - only appends; never rewrites or removes existing lines;
 * - refuses if the variable is already present (rotating the key changes every
 *   future pseudonym, so existing references would no longer match: rotation
 *   must be a deliberate, documented decision, not a re-run of this script);
 * - refuses to write a file that git would track.
 *
 * Usage: node scripts/generate-pseudonym-key.mjs [--file .env.local]
 * For a hosted environment, generate the value with this script into a local
 * file and copy it into the provider's secret store by hand; never commit it.
 */
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const NAME = "LAYERNET_PSEUDONYM_KEY";
const fileFlag = process.argv.indexOf("--file");
const file = fileFlag === -1 ? ".env.local" : process.argv[fileFlag + 1];
if (!file) {
  console.error("--file needs a path.");
  process.exit(2);
}

try {
  execFileSync("git", ["check-ignore", "-q", file], { stdio: "ignore" });
} catch {
  console.error(`${file} is not ignored by git; refusing to write a secret into it.`);
  process.exit(2);
}

const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
if (new RegExp(`^\\s*${NAME}\\s*=`, "m").test(existing)) {
  console.error(`${NAME} is already set in ${file}; nothing changed. Rotation must be deliberate (see docs/architecture/DATABASE.md).`);
  process.exit(1);
}

// 32 random bytes → 43 base64url characters (the app requires at least 32).
const key = randomBytes(32).toString("base64url");
const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";
appendFileSync(file, `${separator}# D4 pseudonymization key for account/device references. Secret; do not commit or rotate casually.\n${NAME}=${key}\n`, {
  mode: 0o600,
});
console.log(`Added ${NAME} to ${file} (value not printed).`);

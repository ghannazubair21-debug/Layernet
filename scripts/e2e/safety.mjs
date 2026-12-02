// @ts-check
/**
 * Safety rules for the signed-in browser tests. They never print a value and
 * never touch the network. The run refuses to start unless every rule holds.
 */
import { existsSync, readFileSync } from "node:fs";

/** Files `next dev` loads by itself. Every name in them is overridden for the test server. */
export const NEXT_ENV_FILES = [".env.development.local", ".env.local", ".env.development", ".env"];
export const E2E_ENV_FILE = ".env.e2e.local";

/**
 * @param {string} file
 * @returns {Record<string, string>}
 */
export function readEnvFile(file) {
  if (!existsSync(file)) return {};
  /** @type {Record<string, string>} */
  const values = {};
  for (const line of readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]\s*(.*)$/.exec(line);
    if (match) values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

/**
 * Frontend API host inside a Clerk publishable key, or "" when it is not one.
 * @param {string} key
 */
export function clerkHost(key) {
  const encoded = /^pk_(?:test|live)_(.+)$/.exec(key)?.[1];
  return encoded ? Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "") : "";
}

/**
 * @param {{ e2e: Record<string, string>; app: Record<string, string>[]; env: Record<string, string | undefined> }} input
 *   e2e: the test keys; app: every env file the app itself uses; env: the current process environment.
 * @returns {string[]} reasons to refuse; empty means safe.
 */
export function safetyProblems({ e2e, app, env }) {
  const pk = e2e.E2E_CLERK_PUBLISHABLE_KEY ?? "";
  const sk = e2e.E2E_CLERK_SECRET_KEY ?? "";
  const problems = [];
  if (!pk.startsWith("pk_test_")) problems.push("E2E_CLERK_PUBLISHABLE_KEY is missing or not a test key.");
  if (!sk.startsWith("sk_test_")) problems.push("E2E_CLERK_SECRET_KEY is missing or not a test key.");
  if (!/^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(clerkHost(pk))) problems.push("The test publishable key does not name a Clerk development instance.");
  for (const source of [...app, env]) {
    const appPk = source.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
    if (appPk && (appPk === pk || clerkHost(appPk) === clerkHost(pk))) problems.push("The test Clerk app is the same one LayerNet uses.");
    if (source.CLERK_SECRET_KEY && source.CLERK_SECRET_KEY === sk) problems.push("The test Clerk secret key is the same one LayerNet uses.");
  }
  if (env.VERCEL || env.VERCEL_ENV) problems.push("Signed-in tests never run on Vercel.");
  if (env.CI) problems.push("Signed-in tests are approved for local runs only.");
  return [...new Set(problems)];
}

const CREDENTIAL_NAME = /KEY|SECRET|TOKEN|PASSWORD|DATABASE|POSTGRES|^PG|^NEON|^LAYERNET_|^VERCEL|^CLERK|^GOOGLE|^GEMINI|^NODE_ENV$/i;

/**
 * Environment for the test server. Names the app's env files define are set to
 * empty (Next never overrides a variable that is already set), then replaced
 * with test values where needed, so no real credential reaches the server.
 *
 * @param {{ base: Record<string, string | undefined>; app: Record<string, string>[]; test: Record<string, string> }} input
 * @returns {Record<string, string>}
 */
export function testServerEnv({ base, app, test }) {
  /** @type {Record<string, string>} */
  const result = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !CREDENTIAL_NAME.test(name)) result[name] = value;
  }
  for (const source of app) for (const name of Object.keys(source)) result[name] = "";
  return {
    ...result,
    GOOGLE_GENERATIVE_AI_API_KEY: "",
    LAYERNET_E2E_AUTH_BYPASS: "",
    NEXT_TELEMETRY_DISABLED: "1",
    ...test,
  };
}

/** @param {string} url */
export function isLoopbackTestDatabase(url) {
  try {
    const { hostname, pathname, search } = new URL(url);
    return hostname === "127.0.0.1" && pathname === "/layernet_e2e" && search === "";
  } catch {
    return false;
  }
}

/**
 * How the running server authenticates requests.
 *
 * - "clerk": Clerk keys are configured; every protected page and API route
 *   requires a Clerk session (proxy.ts) and route handlers re-check it.
 * - "test-bypass": ONLY for automated browser tests against the local dev
 *   server. Requires NODE_ENV=development AND LAYERNET_E2E_AUTH_BYPASS=1, and
 *   proxy.ts additionally requires a loopback Host. A production build
 *   (NODE_ENV=production) can never enter this mode.
 * - "unconfigured": no Clerk keys. Protected routes fail closed (503); nothing
 *   is served unauthenticated.
 */
export type AuthMode = "clerk" | "test-bypass" | "unconfigured";

export function authMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  if (env.NODE_ENV === "development" && env.LAYERNET_E2E_AUTH_BYPASS === "1") return "test-bypass";
  if (env.CLERK_SECRET_KEY && env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return "clerk";
  return "unconfigured";
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The bypass is honoured only for requests addressed to this machine. */
export function isLoopbackHost(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.trim().toLowerCase();
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return LOOPBACK_HOSTS.has(name);
}

/** Fixed identity used only in test-bypass mode. Not a real user; never written to the database. */
export const TEST_BYPASS_IDENTITY = {
  issuer: "https://layernet.invalid/e2e-test-bypass",
  subject: "e2e-test-user",
} as const;

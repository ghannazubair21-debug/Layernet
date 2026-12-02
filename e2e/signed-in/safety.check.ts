// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isLoopbackTestDatabase, safetyProblems, testServerEnv } from "../../scripts/e2e/safety.mjs";

const pk = (host: string, kind = "test") => `pk_${kind}_${Buffer.from(`${host}$`).toString("base64")}`;
const e2e: Record<string, string> = {
  E2E_CLERK_PUBLISHABLE_KEY: pk("calm-fox-1.clerk.accounts.dev"),
  E2E_CLERK_SECRET_KEY: "sk_test_fixture-e2e",
};
const app: Record<string, string>[] = [{
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: pk("other-app-2.clerk.accounts.dev"),
  CLERK_SECRET_KEY: "sk_test_fixture-app",
  GOOGLE_GENERATIVE_AI_API_KEY: "fixture",
  DATABASE_URL: "postgresql://example.invalid/db",
}];

describe("signed-in test safety", () => {
  it("accepts separate test keys", () => {
    expect(safetyProblems({ e2e, app, env: {} })).toEqual([]);
  });

  const refused: [string, Record<string, string>, Record<string, string>][] = [
    ["no keys", {}, {}],
    ["a live publishable key", { ...e2e, E2E_CLERK_PUBLISHABLE_KEY: pk("clerk.example.com", "live") }, {}],
    ["a live secret key", { ...e2e, E2E_CLERK_SECRET_KEY: "sk_live_fixture" }, {}],
    ["the app's publishable key", { ...e2e, E2E_CLERK_PUBLISHABLE_KEY: app[0].NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY }, {}],
    ["the app's secret key", { ...e2e, E2E_CLERK_SECRET_KEY: app[0].CLERK_SECRET_KEY }, {}],
    ["Vercel", e2e, { VERCEL: "1" }],
    ["CI", e2e, { CI: "true" }],
  ];
  it.each(refused)("refuses %s", (_name, keys, env) => {
    expect(safetyProblems({ e2e: keys, app, env })).not.toEqual([]);
  });

  it("never echoes a value in its reasons", () => {
    const reasons = safetyProblems({ e2e: { ...e2e, E2E_CLERK_SECRET_KEY: app[0].CLERK_SECRET_KEY }, app, env: {} }).join(" ");
    expect(reasons).not.toContain("fixture");
  });

  it("blanks every variable the app's env files define and drops inherited credentials", () => {
    const env = testServerEnv({
      base: { PATH: "x", CLERK_SECRET_KEY: "real", NEON_API_KEY: "real", PGPASSWORD: "real", VERCEL: "1", NODE_ENV: "production" },
      app,
      test: { DATABASE_URL: "local" },
    });
    expect(env).toMatchObject({ PATH: "x", GOOGLE_GENERATIVE_AI_API_KEY: "", CLERK_SECRET_KEY: "", DATABASE_URL: "local", LAYERNET_E2E_AUTH_BYPASS: "" });
    for (const name of ["NEON_API_KEY", "PGPASSWORD", "VERCEL", "NODE_ENV"]) expect(env).not.toHaveProperty(name);
    expect(JSON.stringify(env)).not.toContain("real");
  });

  it("recognises only the local test database", () => {
    expect(isLoopbackTestDatabase("postgresql://u:p@127.0.0.1:5/layernet_e2e")).toBe(true);
    for (const url of ["postgresql://u:p@example.invalid/layernet_e2e", "postgresql://u:p@127.0.0.1:5/neondb", "postgresql://u:p@127.0.0.1:5/layernet_e2e?host=x", "nope"]) {
      expect(isLoopbackTestDatabase(url)).toBe(false);
    }
  });
});

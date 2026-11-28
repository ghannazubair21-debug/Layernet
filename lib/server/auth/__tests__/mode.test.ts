// @vitest-environment node
import { describe, expect, it } from "vitest";
import { authMode, isLoopbackHost } from "../mode";
import { clerkCspSources, clerkFrontendApiOrigin } from "@/lib/clerkCsp";

const KEYS = { CLERK_SECRET_KEY: "sk_test_x", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_x" };
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;

describe("authMode", () => {
  it("uses Clerk when both keys are configured", () => {
    expect(authMode(env({ NODE_ENV: "production", ...KEYS }))).toBe("clerk");
  });

  it("fails closed (unconfigured) when a key is missing", () => {
    expect(authMode(env({ NODE_ENV: "production" }))).toBe("unconfigured");
    expect(authMode(env({ NODE_ENV: "production", CLERK_SECRET_KEY: "sk_test_x" }))).toBe("unconfigured");
  });

  it("never enters the test bypass in a production build, even with the flag set", () => {
    expect(authMode(env({ NODE_ENV: "production", LAYERNET_E2E_AUTH_BYPASS: "1", ...KEYS }))).toBe("clerk");
    expect(authMode(env({ NODE_ENV: "production", LAYERNET_E2E_AUTH_BYPASS: "1" }))).toBe("unconfigured");
    expect(authMode(env({ NODE_ENV: "test", LAYERNET_E2E_AUTH_BYPASS: "1" }))).toBe("unconfigured");
  });

  it("enters the test bypass only on the dev server with the explicit flag", () => {
    expect(authMode(env({ NODE_ENV: "development", LAYERNET_E2E_AUTH_BYPASS: "1", ...KEYS }))).toBe("test-bypass");
    expect(authMode(env({ NODE_ENV: "development", LAYERNET_E2E_AUTH_BYPASS: "true", ...KEYS }))).toBe("clerk");
  });
});

describe("isLoopbackHost", () => {
  it.each(["127.0.0.1:3000", "localhost", "LOCALHOST:3000", "[::1]:3000"])("accepts %s", (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });
  it.each([null, "", "layernet.vercel.app", "127.0.0.1.evil.example", "localhost.evil.example:3000"])("rejects %s", (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
});

describe("Clerk CSP sources", () => {
  const key = (host: string) => `pk_test_${Buffer.from(`${host}$`).toString("base64")}`;

  it("decodes the exact Frontend API origin from the publishable key", () => {
    expect(clerkFrontendApiOrigin(key("happy-cat-12.clerk.accounts.dev"))).toBe("https://happy-cat-12.clerk.accounts.dev");
  });

  it("adds nothing for a missing or malformed key", () => {
    expect(clerkCspSources(undefined).script).toEqual([]);
    expect(clerkFrontendApiOrigin("pk_test_" + Buffer.from("evil.com' 'unsafe-eval$").toString("base64"))).toBeNull();
    expect(clerkFrontendApiOrigin("not-a-key")).toBeNull();
  });

  it("never allows arbitrary https: scripts", () => {
    const sources = clerkCspSources(key("happy-cat-12.clerk.accounts.dev"));
    expect(sources.script).not.toContain("https:");
    expect(sources.script).toEqual([
      "https://happy-cat-12.clerk.accounts.dev",
      "https://challenges.cloudflare.com",
      "https://*.protect.clerk.com",
    ]);
  });
});

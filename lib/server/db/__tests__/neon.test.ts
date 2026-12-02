// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for the Neon Pool: an EventEmitter that records its options and
// answers queries, so no network or credentials are needed.
const pools: FakePool[] = [];
class FakePool extends EventEmitter {
  constructor(public options: { connectionString: string }) {
    super();
    pools.push(this);
  }
  async query() {
    return { rows: [{ ok: 1 }] };
  }
}
const neonConfig = vi.hoisted((): Record<string, unknown> => ({}));
vi.mock("@neondatabase/serverless", () => ({ Pool: FakePool, neonConfig }));

const SECRET_URL = "postgresql://user:s3cret-password@example-host.invalid/db";

describe("Neon adapter", () => {
  beforeEach(async () => {
    pools.length = 0;
    vi.stubEnv("DATABASE_URL", SECRET_URL);
    (await import("../neon")).resetDatabasePoolForTests();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does not create a pool until the first query", async () => {
    const { getDatabase } = await import("../neon");
    const db = getDatabase();
    expect(pools).toHaveLength(0);
    await db.query("SELECT 1");
    expect(pools).toHaveLength(1);
  });

  it("fails closed with DatabaseUnavailableError when DATABASE_URL is missing", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const { getDatabase } = await import("../neon");
    await expect(getDatabase().query("SELECT 1")).rejects.toMatchObject({ name: "DatabaseUnavailableError" });
  });

  it("on Vercel uses only LAYERNET_DATABASE_URL and refuses the owner login", async () => {
    const { resolveDatabaseUrl } = await import("../neon");
    const runtime = "postgresql://layernet_runtime:pw@ep-x-pooler.example.invalid/neondb";
    const owner = "postgresql://neondb_owner:pw@ep-x-pooler.example.invalid/neondb";
    for (const VERCEL_ENV of ["production", "preview"]) {
      expect(resolveDatabaseUrl({ VERCEL_ENV, DATABASE_URL: owner, LAYERNET_DATABASE_URL: runtime })).toBe(runtime);
      expect(() => resolveDatabaseUrl({ VERCEL_ENV, DATABASE_URL: owner })).toThrow(/LAYERNET_DATABASE_URL is not set/);
      expect(() => resolveDatabaseUrl({ VERCEL_ENV, LAYERNET_DATABASE_URL: owner })).toThrow(/not the owner/);
      expect(() => resolveDatabaseUrl({ VERCEL_ENV, LAYERNET_DATABASE_URL: "not a url" })).toThrow(/not a valid/);
    }
    expect(resolveDatabaseUrl({ DATABASE_URL: runtime })).toBe(runtime);
    expect(resolveDatabaseUrl({ VERCEL_ENV: "development", DATABASE_URL: owner })).toBe(owner);
  });

  it("never puts connection details in the refusal message", async () => {
    const { resolveDatabaseUrl } = await import("../neon");
    const error = (() => {
      try {
        resolveDatabaseUrl({ VERCEL_ENV: "production", LAYERNET_DATABASE_URL: SECRET_URL.replace("user", "neondb_owner") });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error?.name).toBe("DatabaseUnavailableError");
    expect(error?.message).not.toContain("s3cret-password");
    expect(error?.message).not.toContain("example-host");
  });

  describe("local test proxy (LAYERNET_E2E_DB_PROXY)", () => {
    const local = "postgresql://layernet_runtime:pw@127.0.0.1:55432/layernet_e2e";
    const on: Record<string, string | undefined> = { NODE_ENV: "development", LAYERNET_E2E_DB_PROXY: "127.0.0.1:55433" };

    it("is off unless the flag is set", async () => {
      const { resolveLocalTestProxy } = await import("../neon");
      expect(resolveLocalTestProxy(local, { NODE_ENV: "development" })).toBeNull();
      expect(resolveLocalTestProxy(SECRET_URL, { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production" })).toBeNull();
      expect(resolveLocalTestProxy(local, on)).toBe("127.0.0.1:55433");
    });

    const refused: [string, string, Record<string, string | undefined>][] = [
      ["production build", local, { ...on, NODE_ENV: "production" }],
      ["test environment", local, { ...on, NODE_ENV: "test" }],
      ["unset NODE_ENV", local, { ...on, NODE_ENV: undefined }],
      ["Vercel", local, { ...on, VERCEL: "1" }],
      ["Vercel Production", local, { ...on, VERCEL_ENV: "production" }],
      ["Vercel Preview", local, { ...on, VERCEL_ENV: "preview" }],
      ["remote database", SECRET_URL, on],
      ["lookalike host", local.replace("127.0.0.1", "127.0.0.1.example.invalid"), on],
      ["host override in options", local + "?host=example.invalid", on],
      ["other database name", local.replace("layernet_e2e", "neondb"), on],
      ["invalid connection string", "not a url", on],
      ["remote proxy", local, { ...on, LAYERNET_E2E_DB_PROXY: "proxy.example.invalid:443" }],
      ["proxy with a path", local, { ...on, LAYERNET_E2E_DB_PROXY: "127.0.0.1:1/x" }],
      ["proxy with credentials", local, { ...on, LAYERNET_E2E_DB_PROXY: "127.0.0.1:1@example.invalid" }],
    ];
    it.each(refused)("refuses the flag: %s", async (_name, url, env) => {
      const { resolveLocalTestProxy } = await import("../neon");
      expect(() => resolveLocalTestProxy(url, env)).toThrow(/only allowed for the local signed-in test database/);
    });

    it("never changes driver settings without the flag, and opens no pool when refused", async () => {
      const { getDatabase, resetDatabasePoolForTests } = await import("../neon");
      await getDatabase().query("SELECT 1");
      expect(neonConfig).toEqual({});

      resetDatabasePoolForTests();
      pools.length = 0;
      vi.stubEnv("LAYERNET_E2E_DB_PROXY", "127.0.0.1:55433");
      await expect(getDatabase().query("SELECT 1")).rejects.toMatchObject({ name: "DatabaseUnavailableError" });
      expect(pools).toHaveLength(0);
      expect(neonConfig).toEqual({});
    });
  });

  it("handles idle connection errors instead of crashing, and never logs connection details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { getDatabase } = await import("../neon");
    await getDatabase().query("SELECT 1");
    const [pool] = pools;
    expect(pool.listenerCount("error")).toBe(1);

    const error = Object.assign(new Error(`connection to ${SECRET_URL} terminated`), { code: "57P01" });
    // With no listener, EventEmitter#emit("error") throws: this is the crash being prevented.
    expect(() => pool.emit("error", error, {})).not.toThrow();

    expect(log).toHaveBeenCalledTimes(1);
    const message = String(log.mock.calls[0][0]);
    expect(message).toContain("57P01");
    expect(message).not.toContain("s3cret-password");
    expect(message).not.toContain("example-host");
  });
});

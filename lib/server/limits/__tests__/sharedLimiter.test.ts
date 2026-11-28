// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/server/db/database";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { acquireLease, consumeRateLimit } from "../sharedLimiter";
import { enforceLimits, type OperationPolicy } from "../policies";

let db: Database;
let pg: PGlite;
beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
}, 30_000);
afterAll(async () => {
  await pg.close();
});

let n = 0;
const unique = (prefix: string) => `${prefix}-${++n}-${Math.random().toString(36).slice(2)}`;
const at = (iso: string) => new Date(iso);
const never = () => 1; // disable random pruning in assertions

describe("consumeRateLimit", () => {
  const rule = { name: "t", limit: 3, windowSeconds: 60 };

  it("allows requests up to the limit and denies the next", async () => {
    const key = unique("user");
    const now = at("2026-11-28T10:00:00.000Z");
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await consumeRateLimit(db, key, rule, now, never));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3].retryAfterSeconds).toBeGreaterThan(0);
  });

  it("keeps separate users independent", async () => {
    const now = at("2026-11-28T10:00:00.000Z");
    const a = unique("a");
    const b = unique("b");
    for (let i = 0; i < 3; i++) await consumeRateLimit(db, a, rule, now, never);
    expect((await consumeRateLimit(db, a, rule, now, never)).allowed).toBe(false);
    expect((await consumeRateLimit(db, b, rule, now, never)).allowed).toBe(true);
  });

  it("is shared across instances: counts from every caller add up", async () => {
    // Two "instances" are two independent callers using the same database.
    const instanceA = db;
    const instanceB: Database = { ...db };
    const key = unique("shared");
    const now = at("2026-11-28T10:00:10.000Z");
    await consumeRateLimit(instanceA, key, rule, now, never);
    await consumeRateLimit(instanceB, key, rule, now, never);
    await consumeRateLimit(instanceA, key, rule, now, never);
    expect((await consumeRateLimit(instanceB, key, rule, now, never)).allowed).toBe(false);
  });

  it("does not let simultaneous requests slip past the limit", async () => {
    const key = unique("burst");
    const now = at("2026-11-28T10:00:20.000Z");
    const results = await Promise.all(Array.from({ length: 10 }, () => consumeRateLimit(db, key, rule, now, never)));
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
  });

  it("recovers as the sliding window moves on", async () => {
    const key = unique("recover");
    for (let i = 0; i < 4; i++) await consumeRateLimit(db, key, rule, at("2026-11-28T10:00:59.000Z"), never);
    // Just after the window boundary the previous window still weighs almost fully.
    expect((await consumeRateLimit(db, key, rule, at("2026-11-28T10:01:01.000Z"), never)).allowed).toBe(false);
    // Two windows later nothing remains.
    expect((await consumeRateLimit(db, key, rule, at("2026-11-28T10:03:00.000Z"), never)).allowed).toBe(true);
  });

  it("prunes expired counters", async () => {
    const key = unique("prune");
    await consumeRateLimit(db, key, rule, at("2026-11-01T00:00:00.000Z"), never);
    await consumeRateLimit(db, unique("other"), rule, at("2026-11-28T12:00:00.000Z"), () => 0);
    const left = await db.query("SELECT count(*)::int AS n FROM rate_limit_counters WHERE bucket = $1", [`t:${key}`]);
    expect(left.rows[0].n).toBe(0);
  });
});

describe("acquireLease", () => {
  const rule = { name: "lease", maxConcurrent: 2, ttlSeconds: 30 };

  it("grants up to the concurrency limit and releases slots", async () => {
    const resource = unique("res");
    const now = at("2026-11-28T10:00:00.000Z");
    const first = await acquireLease(db, resource, "h1", rule, now);
    const second = await acquireLease(db, resource, "h2", rule, now);
    const third = await acquireLease(db, resource, "h3", rule, now);
    expect([first.acquired, second.acquired, third.acquired]).toEqual([true, true, false]);
    if (!third.acquired) expect(third.retryAfterSeconds).toBe(30);

    if (first.acquired) await first.release();
    expect((await acquireLease(db, resource, "h4", rule, now)).acquired).toBe(true);
  });

  it("recovers a slot whose holder crashed once its lease expires", async () => {
    const resource = unique("crash");
    const t0 = at("2026-11-28T10:00:00.000Z");
    await acquireLease(db, resource, "crashed-1", rule, t0);
    await acquireLease(db, resource, "crashed-2", rule, t0);
    expect((await acquireLease(db, resource, "h", rule, at("2026-11-28T10:00:29.000Z"))).acquired).toBe(false);
    expect((await acquireLease(db, resource, "h", rule, at("2026-11-28T10:00:30.000Z"))).acquired).toBe(true);
  });

  it("never grants more than the limit to simultaneous callers", async () => {
    const resource = unique("race");
    const now = at("2026-11-28T10:00:00.000Z");
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => acquireLease(db, resource, `h${i}`, rule, now)));
    expect(results.filter((r) => r.acquired)).toHaveLength(2);
  });

  it("release is idempotent", async () => {
    const lease = await acquireLease(db, unique("idem"), "h", rule, at("2026-11-28T10:00:00.000Z"));
    expect(lease.acquired).toBe(true);
    if (lease.acquired) {
      await lease.release();
      await expect(lease.release()).resolves.toBeUndefined();
    }
  });
});

describe("enforceLimits", () => {
  const policy: OperationPolicy = {
    perUser: { name: "p-user", limit: 2, windowSeconds: 60 },
    perWorkspace: { name: "p-ws", limit: 3, windowSeconds: 60 },
    userConcurrency: { name: "p-user-active", maxConcurrent: 1, ttlSeconds: 30 },
    globalConcurrency: { name: "p-global-active", maxConcurrent: 5, ttlSeconds: 30 },
  };

  it("allows, then returns 429 with Retry-After when a user is over the limit", async () => {
    const keys = { userKey: unique("u"), workspaceKey: unique("w") };
    const now = at("2026-11-28T11:00:00.000Z");
    const first = await enforceLimits(db, policy, keys, now);
    expect(first.ok).toBe(true);
    if (first.ok) await first.release();
    const second = await enforceLimits(db, policy, keys, now);
    if (second.ok) await second.release();
    const third = await enforceLimits(db, policy, keys, now);
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.response.status).toBe(429);
      expect(Number(third.response.headers.get("Retry-After"))).toBeGreaterThan(0);
    }
  });

  it("applies the per-workspace limit across different users", async () => {
    const workspaceKey = unique("ws");
    const now = at("2026-11-28T11:00:00.000Z");
    const outcomes = [];
    for (let i = 0; i < 4; i++) {
      const result = await enforceLimits(db, policy, { userKey: unique("member"), workspaceKey }, now);
      if (result.ok) await result.release();
      outcomes.push(result.ok);
    }
    expect(outcomes).toEqual([true, true, true, false]);
  });

  it("refuses a second concurrent operation for the same user until the first is released", async () => {
    const keys = { userKey: unique("u"), workspaceKey: unique("w") };
    const now = at("2026-11-28T11:00:00.000Z");
    const first = await enforceLimits(db, policy, keys, now);
    const second = await enforceLimits(db, policy, keys, now);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (first.ok) await first.release();
  });

  it("fails closed with 503 when the limiter's database is unavailable", async () => {
    const broken: Database = {
      query: vi.fn(async () => {
        throw new Error("connection refused");
      }),
      exec: vi.fn(async () => undefined),
      transaction: vi.fn(async () => {
        throw new Error("connection refused");
      }),
    };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await enforceLimits(broken, policy, { userKey: "u", workspaceKey: "w" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      expect(await result.response.json()).toEqual({
        error: "Request limits could not be checked, so the request was not run. Retry shortly.",
      });
    }
  });
});

/**
 * Which limits protect which operation, and how a request is checked.
 *
 * Values are engineering defaults chosen to stay well inside free-tier
 * provider quotas for a small team; they are not measured capacity figures.
 * Change them here (one place) and the tests document the behaviour.
 */
import type { Database } from "@/lib/server/db/database";
import { acquireLease, consumeRateLimit, type LeaseRule, type RateRule } from "./sharedLimiter";

export interface OperationPolicy {
  perUser: RateRule;
  perWorkspace: RateRule;
  /** Concurrency per user. */
  userConcurrency: LeaseRule;
  /** Concurrency across all users and instances (protects a shared, expensive resource). */
  globalConcurrency: LeaseRule;
}

export const CHAT_POLICY: OperationPolicy = {
  perUser: { name: "chat-user", limit: 20, windowSeconds: 600 },
  perWorkspace: { name: "chat-workspace", limit: 100, windowSeconds: 600 },
  // Chat requests time out at 25 s (app/api/chat/route.ts); 60 s covers that with margin.
  userConcurrency: { name: "chat-user-active", maxConcurrent: 2, ttlSeconds: 60 },
  globalConcurrency: { name: "chat-global-active", maxConcurrent: 10, ttlSeconds: 60 },
};

export const BENCHMARK_POLICY: OperationPolicy = {
  perUser: { name: "benchmark-user", limit: 10, windowSeconds: 3600 },
  perWorkspace: { name: "benchmark-workspace", limit: 30, windowSeconds: 3600 },
  // Inference times out at 120 s (app/api/benchmark/route.ts); 180 s covers that with margin.
  userConcurrency: { name: "benchmark-user-active", maxConcurrent: 1, ttlSeconds: 180 },
  globalConcurrency: { name: "benchmark-global-active", maxConcurrent: 2, ttlSeconds: 180 },
};

/** Writes to transactions and cases: cheap database work, limited against floods, not normal use. */
export const RECORDS_WRITE_POLICY: OperationPolicy = {
  perUser: { name: "records-user", limit: 120, windowSeconds: 600 },
  perWorkspace: { name: "records-workspace", limit: 600, windowSeconds: 600 },
  userConcurrency: { name: "records-user-active", maxConcurrent: 4, ttlSeconds: 30 },
  globalConcurrency: { name: "records-global-active", maxConcurrent: 50, ttlSeconds: 30 },
};

export type LimitResult =
  | { ok: true; release: () => Promise<void> }
  | { ok: false; response: Response };

const limited = (message: string, retryAfterSeconds: number): LimitResult => ({
  ok: false,
  response: Response.json(
    { error: message },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds), "Cache-Control": "no-store" } },
  ),
});

/**
 * Applies a policy for one request. On success the caller must call
 * `release()` when the operation ends (leases also expire on their own).
 * Any limiter failure denies the request (503): protection is never skipped.
 */
export async function enforceLimits(
  db: Database,
  policy: OperationPolicy,
  keys: { userKey: string; workspaceKey: string },
  now: Date = new Date(),
): Promise<LimitResult> {
  const releases: Array<() => Promise<void>> = [];
  const releaseAll = async () => {
    await Promise.allSettled(releases.splice(0).map((release) => release()));
  };
  try {
    const user = await consumeRateLimit(db, keys.userKey, policy.perUser, now);
    if (!user.allowed) return limited("Too many requests. Retry later.", user.retryAfterSeconds);
    const workspace = await consumeRateLimit(db, keys.workspaceKey, policy.perWorkspace, now);
    if (!workspace.allowed) return limited("This workspace has reached its request limit. Retry later.", workspace.retryAfterSeconds);

    const userLease = await acquireLease(db, keys.userKey, keys.userKey, policy.userConcurrency, now);
    if (!userLease.acquired) return limited("You already have a request in progress. Retry shortly.", userLease.retryAfterSeconds);
    releases.push(userLease.release);

    const globalLease = await acquireLease(db, "all", keys.userKey, policy.globalConcurrency, now);
    if (!globalLease.acquired) {
      await releaseAll();
      return limited("The service is busy. Retry shortly.", globalLease.retryAfterSeconds);
    }
    releases.push(globalLease.release);
    return { ok: true, release: releaseAll };
  } catch {
    await releaseAll();
    console.error("[layernet:limits] shared limiter unavailable; request denied.");
    return {
      ok: false,
      response: Response.json(
        { error: "Request limits could not be checked, so the request was not run. Retry shortly." },
        { status: 503, headers: { "Retry-After": "10", "Cache-Control": "no-store" } },
      ),
    };
  }
}

/**
 * Shared (cross-instance) rate limits and concurrency leases backed by the
 * application's Postgres database (migration 0002).
 *
 * Why Postgres: every application instance already shares this database, so
 * limits hold across instances without another paid service. A backend such
 * as Redis can implement the same two functions later.
 *
 * Failure policy: callers must treat a thrown error as "deny" (fail closed);
 * see enforceLimits in ./policies.ts. An outage never removes protection.
 */
import { randomUUID } from "node:crypto";
import type { Database } from "@/lib/server/db/database";

export interface RateRule {
  /** Identifies the rule in the bucket key and in responses. */
  name: string;
  limit: number;
  windowSeconds: number;
}

export interface RateDecision {
  allowed: boolean;
  /** Sliding-window estimate including this request. */
  used: number;
  limit: number;
  retryAfterSeconds: number;
}

/** Probability of pruning expired rows on a call; keeps the tables small without a scheduler. */
const PRUNE_PROBABILITY = 0.02;

/**
 * Counts one request against `bucket` under `rule` and decides whether it is
 * allowed, using a sliding-window approximation over two fixed windows:
 * estimate = previousWindowHits × (1 − elapsed fraction) + currentWindowHits.
 * The increment and read happen in one statement, so concurrent instances
 * cannot both slip under the limit by reading stale counts.
 * Denied requests are counted too, so retry storms stay blocked.
 */
export async function consumeRateLimit(
  db: Database,
  bucket: string,
  rule: RateRule,
  now: Date = new Date(),
  random: () => number = Math.random,
): Promise<RateDecision> {
  const windowMs = rule.windowSeconds * 1000;
  const currentStart = Math.floor(now.getTime() / windowMs) * windowMs;
  const previousStart = currentStart - windowMs;
  const key = `${rule.name}:${bucket}`;

  const { rows } = await db.query<{ current: number; previous: number }>(
    `WITH bumped AS (
       INSERT INTO rate_limit_counters (bucket, window_start, hits, expires_at)
       VALUES ($1, $2, 1, $3)
       ON CONFLICT (bucket, window_start) DO UPDATE SET hits = rate_limit_counters.hits + 1
       RETURNING hits
     )
     SELECT (SELECT hits FROM bumped)::int AS current,
            coalesce((SELECT hits FROM rate_limit_counters WHERE bucket = $1 AND window_start = $4), 0)::int AS previous`,
    [key, new Date(currentStart).toISOString(), new Date(currentStart + 2 * windowMs).toISOString(), new Date(previousStart).toISOString()],
  );

  if (random() < PRUNE_PROBABILITY) {
    await db.query("DELETE FROM rate_limit_counters WHERE expires_at < $1", [now.toISOString()]);
  }

  const elapsedFraction = (now.getTime() - currentStart) / windowMs;
  const current = Number(rows[0].current);
  const previous = Number(rows[0].previous);
  const used = previous * (1 - elapsedFraction) + current;
  const allowed = used <= rule.limit;

  // Advisory hint only: the time left in the current window. The decision itself
  // is always recomputed on the next request.
  const retryAfterMs = currentStart + windowMs - now.getTime();
  return {
    allowed,
    used: Math.ceil(used),
    limit: rule.limit,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
  };
}

export interface LeaseRule {
  name: string;
  /** Maximum simultaneously active leases for one resource key. */
  maxConcurrent: number;
  /** A lease stops counting after this long even if never released (crash safety). */
  ttlSeconds: number;
}

export type LeaseResult =
  | { acquired: true; leaseId: string; release: () => Promise<void> }
  | { acquired: false; retryAfterSeconds: number };

/**
 * Takes one of `rule.maxConcurrent` slots for `resource`. Acquisition is
 * serialised per resource with a transaction-scoped advisory lock, so two
 * instances cannot both take the last slot. Expired leases are ignored and
 * removed, which is how a crashed holder's slot is recovered.
 */
export async function acquireLease(
  db: Database,
  resource: string,
  holder: string,
  rule: LeaseRule,
  now: Date = new Date(),
): Promise<LeaseResult> {
  const key = `${rule.name}:${resource}`;
  const leaseId = randomUUID();
  const outcome = await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`layernet:lease:${key}`]);
    await tx.query("DELETE FROM resource_leases WHERE resource = $1 AND expires_at <= $2", [key, now.toISOString()]);
    const { rows } = await tx.query<{ active: number; next_expiry: Date | string | null }>(
      "SELECT count(*)::int AS active, min(expires_at) AS next_expiry FROM resource_leases WHERE resource = $1",
      [key],
    );
    const active = Number(rows[0].active);
    if (active >= rule.maxConcurrent) {
      const nextExpiry = rows[0].next_expiry ? new Date(rows[0].next_expiry).getTime() : now.getTime() + rule.ttlSeconds * 1000;
      return { acquired: false as const, retryAfterSeconds: Math.max(1, Math.ceil((nextExpiry - now.getTime()) / 1000)) };
    }
    await tx.query(
      "INSERT INTO resource_leases (id, resource, holder, acquired_at, expires_at) VALUES ($1, $2, $3, $4, $5)",
      [leaseId, key, holder.slice(0, 200), now.toISOString(), new Date(now.getTime() + rule.ttlSeconds * 1000).toISOString()],
    );
    return { acquired: true as const };
  });

  if (!outcome.acquired) return outcome;
  let released = false;
  return {
    acquired: true,
    leaseId,
    release: async () => {
      if (released) return;
      released = true;
      await db.query("DELETE FROM resource_leases WHERE id = $1", [leaseId]);
    },
  };
}

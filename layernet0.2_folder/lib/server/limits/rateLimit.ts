import { createHash } from "node:crypto";
import type { Database } from "@/lib/server/db/database";

/**
 * Fixed-window rate limiting stored in the database, so every server instance
 * shares the same counters. One atomic upsert per request.
 */
export type RatePolicy = { name: string; limit: number; windowMs: number };

export const RATE_POLICIES = {
  /** Browser uploads: parsing and validating up to 10,000 rows is the expensive step. */
  upload: { name: "upload", limit: 20, windowMs: 60 * 60 * 1000 },
  /** External API: batch submissions per key. */
  apiWrite: { name: "api-write", limit: 30, windowMs: 60 * 1000 },
  /** External API: status and row reads per key. */
  apiRead: { name: "api-read", limit: 240, windowMs: 60 * 1000 },
  /** Credential creation per user. */
  keyCreate: { name: "key-create", limit: 10, windowMs: 60 * 60 * 1000 },
} as const satisfies Record<string, RatePolicy>;

export type RateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export async function consumeRateLimit(db: Database, policy: RatePolicy, subject: string, now = Date.now()): Promise<RateDecision> {
  const key = createHash("sha256").update(`${policy.name}\u0000${subject}`).digest("hex");
  const windowStart = Math.floor(now / policy.windowMs) * policy.windowMs;
  const { rows } = await db.query(
    `INSERT INTO rate_limit_windows (key_sha256, window_started_at, count) VALUES ($1, $2, 1)
     ON CONFLICT (key_sha256) DO UPDATE SET
       count = CASE WHEN rate_limit_windows.window_started_at = EXCLUDED.window_started_at
                    THEN rate_limit_windows.count + 1 ELSE 1 END,
       window_started_at = EXCLUDED.window_started_at
     RETURNING count`,
    [key, new Date(windowStart).toISOString()],
  );
  const count = Number(rows[0]?.count ?? 1);
  if (count <= policy.limit) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowStart + policy.windowMs - now) / 1000)) };
}

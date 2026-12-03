import { createHash } from "node:crypto";
import type { Database } from "@/lib/server/db/database";

/**
 * Database-backed sign-in throttle (works across server instances). After
 * MAX_FAILURES failed attempts for one email within the window, sign-in for
 * that email is refused until the lock expires. A successful sign-in clears it.
 */
export const MAX_FAILURES = 5;
export const WINDOW_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;

const keyFor = (email: string) => createHash("sha256").update(`sign-in\u0000${email}`).digest("hex");

export async function isLocked(db: Database, email: string, now = new Date()): Promise<boolean> {
  const { rows } = await db.query("SELECT locked_until FROM sign_in_throttle WHERE key_sha256 = $1", [keyFor(email)]);
  const lockedUntil = rows[0]?.locked_until;
  return Boolean(lockedUntil) && new Date(lockedUntil as string | Date).getTime() > now.getTime();
}

export async function recordFailure(db: Database, email: string, now = new Date()): Promise<void> {
  const key = keyFor(email);
  await db.transaction(async (tx) => {
    const { rows } = await tx.query("SELECT failures, window_started_at FROM sign_in_throttle WHERE key_sha256 = $1", [key]);
    const row = rows[0];
    const windowStart = row ? new Date(row.window_started_at as string | Date) : now;
    const inWindow = row && now.getTime() - windowStart.getTime() < WINDOW_MS;
    const failures = inWindow ? Number(row.failures) + 1 : 1;
    const lockedUntil = failures >= MAX_FAILURES ? new Date(now.getTime() + LOCK_MS).toISOString() : null;
    await tx.query(
      `INSERT INTO sign_in_throttle (key_sha256, failures, window_started_at, locked_until) VALUES ($1, $2, $3, $4)
       ON CONFLICT (key_sha256) DO UPDATE SET failures = $2, window_started_at = $3, locked_until = $4`,
      [key, failures, inWindow ? windowStart.toISOString() : now.toISOString(), lockedUntil],
    );
  });
}

export async function clearFailures(db: Database, email: string): Promise<void> {
  await db.query("DELETE FROM sign_in_throttle WHERE key_sha256 = $1", [keyFor(email)]);
}

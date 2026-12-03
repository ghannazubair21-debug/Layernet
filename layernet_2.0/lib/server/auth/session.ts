import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Database } from "@/lib/server/db/database";

/**
 * Opaque, server-side sessions. The browser receives a random 256-bit token in
 * an HttpOnly cookie; the database stores only its SHA-256. Signing out deletes
 * the row, so a copied cookie stops working immediately.
 */
export const SESSION_COOKIE = "layernet_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type SessionUser = { id: string; email: string; displayName: string };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(db: Database, userId: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  await db.query(
    "INSERT INTO sessions (id, user_id, token_sha256, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)",
    [randomUUID(), userId, hashToken(token), now.toISOString(), expiresAt.toISOString()],
  );
  // Opportunistic cleanup of this user's expired sessions.
  await db.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= $2", [userId, now.toISOString()]);
  return { token, expiresAt };
}

export async function findSessionUser(db: Database, token: string | null | undefined, now = new Date()): Promise<SessionUser | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.display_name FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_sha256 = $1 AND s.expires_at > $2`,
    [hashToken(token), now.toISOString()],
  );
  const row = rows[0];
  return row ? { id: String(row.id), email: String(row.email), displayName: String(row.display_name) } : null;
}

export async function deleteSession(db: Database, token: string | null | undefined): Promise<void> {
  if (!token || !TOKEN_PATTERN.test(token)) return;
  await db.query("DELETE FROM sessions WHERE token_sha256 = $1", [hashToken(token)]);
}

/** Reads one cookie value from a raw Cookie header. */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}

/**
 * The cookie is marked Secure whenever the request arrived over HTTPS, and always on a hosted
 * (Vercel) deployment. A local demo over http://127.0.0.1 therefore keeps working, while a
 * hosted deployment never sends the session over plain HTTP.
 */
export function isSecureRequest(request: Request): boolean {
  if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export function sessionCookieHeader(token: string, secure: boolean, maxAgeSeconds = SESSION_TTL_SECONDS): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookieHeader(secure: boolean): string {
  return sessionCookieHeader("", secure, 0);
}

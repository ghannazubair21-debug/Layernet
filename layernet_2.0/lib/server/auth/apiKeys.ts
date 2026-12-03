import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Database } from "@/lib/server/db/database";

/**
 * API keys for external systems that submit transactions.
 *
 * - A key belongs to exactly one user, who created it while signed in. The
 *   owner of every request is taken from the key, never from the request.
 * - Format: lnk_<12-char public prefix>_<43-char secret> (256 random bits).
 *   Only the SHA-256 of the whole key is stored; the key is shown once.
 * - Keys always expire (at most 365 days) and can be revoked at any time.
 * - Scopes: ingest:write (submit batches), ingest:read (read batch status/rows).
 */
export const API_KEY_SCOPES = ["ingest:write", "ingest:read"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
export const API_KEY_EXPIRY_DAYS = [30, 90, 365] as const;
export const MAX_ACTIVE_KEYS = 10;

const KEY_PATTERN = /^lnk_([a-z0-9]{12})_([A-Za-z0-9_-]{43})$/;
const PREFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export const CreateApiKeySchema = z
  .object({
    name: z.string({ error: "Name is required." }).trim().min(1, "Name is required.").max(80, "Name must be at most 80 characters."),
    scopes: z
      .array(z.enum(API_KEY_SCOPES, { error: "Unknown scope." }), { error: "Choose at least one permission." })
      .min(1, "Choose at least one permission.")
      .transform((scopes) => [...new Set(scopes)].sort()),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)], { error: "Choose an expiry of 30, 90 or 365 days." }),
  })
  .strict();

export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  state: "active" | "expired" | "revoked";
};

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const iso = (value: unknown) => (value === null || value === undefined ? null : (value instanceof Date ? value : new Date(String(value))).toISOString());

function scopesOf(value: unknown): ApiKeyScope[] {
  if (Array.isArray(value)) return value.map(String) as ApiKeyScope[];
  // Some drivers return text[] in its literal form: {a,b}
  return String(value).replace(/^\{|\}$/g, "").split(",").filter(Boolean) as ApiKeyScope[];
}

function toView(row: Record<string, unknown>, now = Date.now()): ApiKeyView {
  const revokedAt = iso(row.revoked_at);
  const expiresAt = iso(row.expires_at)!;
  return {
    id: String(row.id),
    name: String(row.name),
    prefix: String(row.key_prefix),
    scopes: scopesOf(row.scopes),
    createdAt: iso(row.created_at)!,
    expiresAt,
    revokedAt,
    lastUsedAt: iso(row.last_used_at),
    state: revokedAt ? "revoked" : Date.parse(expiresAt) <= now ? "expired" : "active",
  };
}

function randomPrefix(): string {
  const bytes = randomBytes(12);
  return Array.from(bytes, (byte) => PREFIX_ALPHABET[byte % PREFIX_ALPHABET.length]).join("");
}

export class TooManyKeysError extends Error {
  constructor() {
    super(`You can have at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`);
    this.name = "TooManyKeysError";
  }
}

/** Creates a key. The returned `key` is the only time the secret exists outside the caller. */
export async function createApiKey(
  db: Database,
  ownerId: string,
  input: z.output<typeof CreateApiKeySchema>,
  now = new Date(),
): Promise<{ key: string; view: ApiKeyView }> {
  const prefix = `lnk_${randomPrefix()}`;
  const key = `${prefix}_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000);
  return db.transaction(async (tx) => {
    const active = await tx.query(
      "SELECT count(*)::int AS n FROM api_keys WHERE owner_id = $1 AND revoked_at IS NULL AND expires_at > $2",
      [ownerId, now.toISOString()],
    );
    if (Number(active.rows[0]?.n ?? 0) >= MAX_ACTIVE_KEYS) throw new TooManyKeysError();
    const { rows } = await tx.query(
      `INSERT INTO api_keys (id, owner_id, name, key_prefix, secret_sha256, scopes, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, ARRAY(SELECT jsonb_array_elements_text($6::jsonb)), $7, $8)
       RETURNING *`,
      [randomUUID(), ownerId, input.name, prefix, sha256(key), JSON.stringify(input.scopes), now.toISOString(), expiresAt.toISOString()],
    );
    return { key, view: toView(rows[0], now.getTime()) };
  });
}

export async function listApiKeys(db: Database, ownerId: string): Promise<ApiKeyView[]> {
  const { rows } = await db.query("SELECT * FROM api_keys WHERE owner_id = $1 ORDER BY created_at DESC", [ownerId]);
  return rows.map((row) => toView(row));
}

/** Revokes one of the owner's keys. Returns null when the key does not exist for this owner. */
export async function revokeApiKey(db: Database, ownerId: string, id: string, now = new Date()): Promise<ApiKeyView | null> {
  const { rows } = await db.query(
    `UPDATE api_keys SET revoked_at = coalesce(revoked_at, $3) WHERE owner_id = $1 AND id = $2 RETURNING *`,
    [ownerId, id, now.toISOString()],
  );
  return rows[0] ? toView(rows[0]) : null;
}

export type ApiPrincipal = { ownerId: string; keyId: string; scopes: ApiKeyScope[] };

export type ApiAuthResult =
  | { ok: true; principal: ApiPrincipal }
  | { ok: false; status: 401; error: string; rejectedKey?: { ownerId: string; keyId: string; reason: "revoked" | "expired" } };

const INVALID = { ok: false, status: 401, error: "Missing or invalid API key. Send it as: Authorization: Bearer <key>." } as const;

/** Authenticates `Authorization: Bearer <key>`. Unknown and wrong keys get the same answer. */
export async function authenticateApiKey(db: Database, authorization: string | null, now = new Date()): Promise<ApiAuthResult> {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  const parts = match ? KEY_PATTERN.exec(match[1]) : null;
  if (!match || !parts) return INVALID;
  const key = match[1];
  const { rows } = await db.query("SELECT * FROM api_keys WHERE key_prefix = $1", [`lnk_${parts[1]}`]);
  const row = rows[0];
  const expected = Buffer.from(row ? String(row.secret_sha256) : "0".repeat(64), "hex");
  const actual = Buffer.from(sha256(key), "hex");
  // Compare even when no row exists, so response time does not reveal valid prefixes.
  const matches = timingSafeEqual(expected, actual) && Boolean(row);
  if (!matches) return INVALID;
  const view = toView(row, now.getTime());
  if (view.state === "revoked") {
    return { ok: false, status: 401, error: "This API key has been revoked.", rejectedKey: { ownerId: String(row.owner_id), keyId: view.id, reason: "revoked" } };
  }
  if (view.state === "expired") {
    return { ok: false, status: 401, error: "This API key has expired. Create a new key.", rejectedKey: { ownerId: String(row.owner_id), keyId: view.id, reason: "expired" } };
  }
  // Record use at most once a minute per key.
  await db.query(
    "UPDATE api_keys SET last_used_at = $2 WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < $2::timestamptz - interval '1 minute')",
    [view.id, now.toISOString()],
  );
  return { ok: true, principal: { ownerId: String(row.owner_id), keyId: view.id, scopes: view.scopes } };
}

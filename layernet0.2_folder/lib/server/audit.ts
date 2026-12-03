import { randomUUID } from "node:crypto";
import type { Database } from "@/lib/server/db/database";

/**
 * Append-only audit trail for ingestion and credential operations. Details
 * carry counts, statuses, names and identifiers only: never transaction
 * values, raw account/device IDs or credentials.
 */
export type AuditActor = { kind: "user"; id: string } | { kind: "api-key"; id: string } | { kind: "system" };

export type AuditAction =
  | "batch.uploaded"
  | "batch.confirmed"
  | "batch.cancelled"
  | "batch.retry_requested"
  | "batch.completed"
  | "api.batch_submitted"
  | "api.idempotent_replay"
  | "api_key.created"
  | "api_key.revoked"
  | "api_key.rejected";

type DetailValue = string | number | boolean | null;

export async function recordAuditEvent(
  db: Database,
  event: {
    ownerId: string;
    actor: AuditActor;
    action: AuditAction;
    target?: { kind: "batch" | "api-key"; id: string };
    details?: Record<string, DetailValue>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_events (id, owner_id, actor_kind, actor_id, action, target_kind, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      randomUUID(),
      event.ownerId,
      event.actor.kind,
      event.actor.kind === "system" ? null : event.actor.id,
      event.action,
      event.target?.kind ?? null,
      event.target?.id ?? null,
      JSON.stringify(event.details ?? {}),
    ],
  );
}

export type AuditEventView = {
  action: string;
  actorKind: string;
  targetKind: string | null;
  targetId: string | null;
  details: Record<string, DetailValue>;
  occurredAt: string;
};

export async function listAuditEvents(
  db: Database,
  ownerId: string,
  options: { targetId?: string; limit?: number } = {},
): Promise<AuditEventView[]> {
  const { rows } = await db.query(
    `SELECT action, actor_kind, target_kind, target_id, details, occurred_at FROM audit_events
     WHERE owner_id = $1 AND ($2::uuid IS NULL OR target_id = $2::uuid)
     ORDER BY occurred_at DESC, id DESC LIMIT $3`,
    [ownerId, options.targetId ?? null, options.limit ?? 50],
  );
  return rows.map((row) => ({
    action: String(row.action),
    actorKind: String(row.actor_kind),
    targetKind: row.target_kind === null ? null : String(row.target_kind),
    targetId: row.target_id === null ? null : String(row.target_id),
    details: (typeof row.details === "string" ? JSON.parse(row.details) : row.details) as Record<string, DetailValue>,
    occurredAt: (row.occurred_at instanceof Date ? row.occurred_at : new Date(String(row.occurred_at))).toISOString(),
  }));
}

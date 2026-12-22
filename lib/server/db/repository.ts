/**
 * Server-side persistence for LayerNet (DATA_CONTRACT_v1 §6 step 3).
 *
 * Every write is validated with the domain zod schema before it reaches SQL,
 * and every row read back is validated again, so a bad row is reported rather
 * than shown. Every read and write is scoped by an explicit workspaceId; there
 * is no query that crosses workspaces. Authorization (roleCan) is the caller's
 * job and happens before these functions are called.
 *
 * Facts, assessments and audit events are append-only here and in the
 * database (see db/migrations/0001_*.sql): this module offers no update path.
 */
import { randomUUID } from "node:crypto";
import {
  AuditEventSchema,
  MembershipSchema,
  RiskAssessmentSchema,
  StoredRiskAssessmentSchema,
  RoleSchema,
  TransactionFactSchema,
  UserSchema,
  WorkspaceSchema,
  type AuditEvent,
  type Membership,
  type RiskAssessment,
  type RiskAssessmentInput,
  type Role,
  type TransactionFact,
  type User,
  type Workspace,
} from "@/lib/domain/contracts";
import type { Database, Row } from "./database";

const iso = (value: unknown): string => (value instanceof Date ? value : new Date(String(value))).toISOString();
const isoOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : iso(value));
const num = (value: unknown): number => (typeof value === "number" ? value : Number(value));
const numOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : num(value));
const json = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);

// ---------------------------------------------------------------------------
// Workspaces, users, memberships
// ---------------------------------------------------------------------------

function toWorkspace(row: Row): Workspace {
  return WorkspaceSchema.parse({ id: row.id, name: row.name, createdAt: iso(row.created_at) });
}

export async function createWorkspace(db: Database, input: { name: string }): Promise<Workspace> {
  const candidate = WorkspaceSchema.parse({ id: randomUUID(), name: input.name, createdAt: new Date().toISOString() });
  const { rows } = await db.query(
    "INSERT INTO workspaces (id, name, created_at) VALUES ($1, $2, $3) RETURNING *",
    [candidate.id, candidate.name, candidate.createdAt],
  );
  return toWorkspace(rows[0]);
}

function toUser(row: Row): User {
  return UserSchema.parse({
    id: row.id,
    identity: { issuer: row.issuer, subject: row.subject },
    displayName: row.display_name,
    createdAt: iso(row.created_at),
    disabledAt: isoOrNull(row.disabled_at),
  });
}

/**
 * Finds the user for an authenticated OIDC identity, creating it on first
 * sign-in. The display name is a profile field and is refreshed; the
 * identity itself never changes.
 */
export async function upsertUserByIdentity(
  db: Database,
  input: { issuer: string; subject: string; displayName: string },
): Promise<User> {
  const candidate = UserSchema.parse({
    id: randomUUID(),
    identity: { issuer: input.issuer, subject: input.subject },
    displayName: input.displayName,
    createdAt: new Date().toISOString(),
    disabledAt: null,
  });
  const { rows } = await db.query(
    `INSERT INTO users (id, issuer, subject, display_name, created_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (issuer, subject) DO UPDATE SET display_name = EXCLUDED.display_name
     RETURNING *`,
    [candidate.id, candidate.identity.issuer, candidate.identity.subject, candidate.displayName, candidate.createdAt],
  );
  return toUser(rows[0]);
}

function toMembership(row: Row): Membership {
  return MembershipSchema.parse({
    workspaceId: row.workspace_id,
    userId: row.user_id,
    role: row.role,
    grantedAt: iso(row.granted_at),
    grantedBy: row.granted_by,
  });
}

/** Grants (or changes) a role and records a member.granted audit event in the same transaction. */
export async function grantMembership(
  db: Database,
  input: { workspaceId: string; userId: string; role: Role; grantedBy: string },
): Promise<Membership> {
  const candidate = MembershipSchema.parse({ ...input, grantedAt: new Date().toISOString() });
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      `INSERT INTO memberships (workspace_id, user_id, role, granted_at, granted_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, user_id)
       DO UPDATE SET role = EXCLUDED.role, granted_at = EXCLUDED.granted_at, granted_by = EXCLUDED.granted_by
       RETURNING *`,
      [candidate.workspaceId, candidate.userId, candidate.role, candidate.grantedAt, candidate.grantedBy],
    );
    await appendAuditEvent(tx, {
      workspaceId: candidate.workspaceId,
      actorUserId: candidate.grantedBy,
      action: "member.granted",
      targetType: "user",
      targetId: candidate.userId,
      details: { role: candidate.role },
    });
    return toMembership(rows[0]);
  });
}

export async function getMembership(db: Database, workspaceId: string, userId: string): Promise<Membership | null> {
  const { rows } = await db.query(
    "SELECT * FROM memberships WHERE workspace_id = $1 AND user_id = $2",
    [workspaceId, userId],
  );
  return rows.length === 0 ? null : toMembership(rows[0]);
}

export async function findUserByIdentity(db: Database, issuer: string, subject: string): Promise<User | null> {
  const { rows } = await db.query("SELECT * FROM users WHERE issuer = $1 AND subject = $2", [issuer, subject]);
  return rows.length === 0 ? null : toUser(rows[0]);
}

export interface WorkspaceMembership {
  workspace: Workspace;
  membership: Membership;
}

/** A user's workspaces, oldest membership first (the first one is the default workspace). */
export async function listMembershipsForUser(db: Database, userId: string): Promise<WorkspaceMembership[]> {
  const { rows } = await db.query(
    `SELECT w.id AS w_id, w.name AS w_name, w.created_at AS w_created_at, m.*
     FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = $1
     ORDER BY m.granted_at, w.id`,
    [userId],
  );
  return rows.map((row) => ({
    workspace: toWorkspace({ id: row.w_id, name: row.w_name, created_at: row.w_created_at }),
    membership: toMembership(row),
  }));
}

/** A workspace member as other members see them: no identity-provider ids, only the name shown in the app. */
export interface WorkspaceMember {
  userId: string;
  displayName: string;
  role: Role;
  disabled: boolean;
}

/** Everyone with a role in the workspace, by name. Used for case assignment and for naming case history actors. */
export async function listWorkspaceMembers(db: Database, workspaceId: string): Promise<WorkspaceMember[]> {
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.disabled_at, m.role
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = $1
     ORDER BY lower(u.display_name), u.id`,
    [workspaceId],
  );
  return rows.map((row) => ({
    userId: String(row.id),
    displayName: String(row.display_name),
    role: RoleSchema.parse(row.role),
    disabled: row.disabled_at !== null && row.disabled_at !== undefined,
  }));
}

// ---------------------------------------------------------------------------
// Transaction facts
// ---------------------------------------------------------------------------

function toTransactionFact(row: Row): TransactionFact {
  return TransactionFactSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    sourceTransactionId: row.source_transaction_id,
    eventTime: iso(row.event_time),
    amount: num(row.amount),
    currency: row.currency ?? null,
    type: row.type,
    accountRef: row.account_ref ?? null,
    channel: row.channel ?? null,
    location: row.location ?? null,
    deviceRef: row.device_ref ?? null,
    provenance: json(row.provenance),
    ingestedAt: iso(row.ingested_at),
  });
}

/** transaction_facts.amount is numeric(20, 4): at most 16 integer digits and 4 decimal places. */
export const MAX_STORABLE_AMOUNT = 1e16;
export const AMOUNT_DECIMAL_PLACES = 4;

/** Thrown when an amount cannot be stored exactly; the fact is not written. */
export class UnstorableAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnstorableAmountError";
  }
}

/**
 * A fact is immutable, so it must be stored exactly as given. Postgres would
 * silently round extra decimal places and reject large values with a raw
 * overflow error; refuse both here with a clear reason instead.
 */
export function assertStorableAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount < 0 || amount >= MAX_STORABLE_AMOUNT) {
    throw new UnstorableAmountError(`Amount must be at least 0 and below ${MAX_STORABLE_AMOUNT}.`);
  }
  if (Number(amount.toFixed(AMOUNT_DECIMAL_PLACES)) !== amount) {
    throw new UnstorableAmountError(`Amount has more than ${AMOUNT_DECIMAL_PLACES} decimal places and would be rounded.`);
  }
}

export type InsertFactResult =
  | { status: "inserted"; fact: TransactionFact }
  /** Same (workspaceId, sourceTransactionId) already exists; nothing was written or merged. */
  | { status: "duplicate"; existingId: string };

/**
 * Records an immutable transaction fact. A repeat of the same
 * sourceTransactionId in a workspace is reported as a duplicate and skipped,
 * never merged or overwritten (DATA_CONTRACT_v1 §6).
 *
 * accountRef/deviceRef must already be pseudonymized by the ingest path (D4).
 */
export async function insertTransactionFact(db: Database, input: TransactionFact): Promise<InsertFactResult> {
  const fact = TransactionFactSchema.parse(input);
  assertStorableAmount(fact.amount);
  const { rows } = await db.query(
    `INSERT INTO transaction_facts (
       id, workspace_id, source_transaction_id, event_time, amount, currency, type,
       account_ref, channel, location, device_ref, provenance_kind, provenance, ingested_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (workspace_id, source_transaction_id) DO NOTHING
     RETURNING *`,
    [
      fact.id, fact.workspaceId, fact.sourceTransactionId, fact.eventTime, fact.amount, fact.currency, fact.type,
      fact.accountRef, fact.channel, fact.location, fact.deviceRef, fact.provenance.kind,
      JSON.stringify(fact.provenance), fact.ingestedAt,
    ],
  );
  if (rows.length > 0) return { status: "inserted", fact: toTransactionFact(rows[0]) };

  const existing = await db.query(
    "SELECT id FROM transaction_facts WHERE workspace_id = $1 AND source_transaction_id = $2",
    [fact.workspaceId, fact.sourceTransactionId],
  );
  return { status: "duplicate", existingId: String(existing.rows[0]?.id) };
}

/**
 * Facts of one (pseudonymized) account in a workspace that happened before
 * `before`, oldest first, for behavioural baselines. Bounded, so a very busy
 * account cannot make one request scan unbounded history.
 */
export async function listPriorFactsForAccount(
  db: Database,
  workspaceId: string,
  accountRef: string,
  before: string,
  limit = 1000,
): Promise<TransactionFact[]> {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT * FROM transaction_facts
       WHERE workspace_id = $1 AND account_ref = $2 AND event_time < $3
       ORDER BY event_time DESC, id
       LIMIT $4
     ) recent ORDER BY event_time, id`,
    [workspaceId, accountRef, before, Math.min(Math.max(Math.trunc(limit), 1), 1000)],
  );
  return rows.map(toTransactionFact);
}

export async function getTransactionFact(db: Database, workspaceId: string, id: string): Promise<TransactionFact | null> {
  const { rows } = await db.query(
    "SELECT * FROM transaction_facts WHERE workspace_id = $1 AND id = $2",
    [workspaceId, id],
  );
  return rows.length === 0 ? null : toTransactionFact(rows[0]);
}

// ---------------------------------------------------------------------------
// Risk assessments
// ---------------------------------------------------------------------------

function toRiskAssessment(row: Row): RiskAssessment {
  return StoredRiskAssessmentSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    transactionId: row.transaction_id,
    assessor: json(row.assessor),
    mode: row.mode,
    featureSchemaVersion: row.feature_schema_version,
    inputSha256: row.input_sha256 ?? null,
    score: num(row.score),
    scoreScale: { min: num(row.score_min), max: num(row.score_max) },
    scoreSemantics: row.score_semantics,
    calibrationRef: row.calibration_ref ?? null,
    threshold: numOrNull(row.threshold),
    decision: row.decision,
    factors: json(row.factors),
    limitations: json(row.limitations),
    assessedAt: isoOrNull(row.assessed_at),
    recordedAt: iso(row.recorded_at),
    legacyImport: row.legacy_import,
    explanation: row.explanation === null || row.explanation === undefined ? null : json(row.explanation),
  });
}

/** Appends one assessment. Re-scoring a transaction is always a new row; earlier rows stay. */
export async function appendRiskAssessment(db: Database, input: RiskAssessmentInput): Promise<RiskAssessment> {
  const a = RiskAssessmentSchema.parse(input);
  const { rows } = await db.query(
    `INSERT INTO risk_assessments (
       id, workspace_id, transaction_id, assessor_kind, assessor, mode, feature_schema_version,
       input_sha256, score, score_min, score_max, score_semantics, calibration_ref, threshold,
       decision, factors, limitations, assessed_at, recorded_at, legacy_import, explanation)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
     RETURNING *`,
    [
      a.id, a.workspaceId, a.transactionId, a.assessor.kind, JSON.stringify(a.assessor), a.mode,
      a.featureSchemaVersion, a.inputSha256, a.score, a.scoreScale.min, a.scoreScale.max, a.scoreSemantics,
      a.calibrationRef, a.threshold, a.decision, JSON.stringify(a.factors), JSON.stringify(a.limitations),
      a.assessedAt, a.recordedAt, a.legacyImport, a.explanation === null ? null : JSON.stringify(a.explanation),
    ],
  );
  return toRiskAssessment(rows[0]);
}

/** All assessments of one transaction, newest first. */
export async function listAssessments(db: Database, workspaceId: string, transactionId: string): Promise<RiskAssessment[]> {
  const { rows } = await db.query(
    `SELECT * FROM risk_assessments
     WHERE workspace_id = $1 AND transaction_id = $2
     ORDER BY recorded_at DESC, id`,
    [workspaceId, transactionId],
  );
  return rows.map(toRiskAssessment);
}

export interface TransactionWithAssessment {
  fact: TransactionFact;
  /** Latest *primary* assessment; shadow assessments never drive what is displayed (invariant 6). */
  latestPrimaryAssessment: RiskAssessment | null;
}

function toTransactionWithAssessment(row: Row): TransactionWithAssessment {
  const assessment = json(row.assessment) as Row | null;
  return {
    fact: toTransactionFact(json(row.fact) as Row),
    latestPrimaryAssessment: assessment ? toRiskAssessment(assessment) : null,
  };
}

/** Most recent transactions of a workspace, each with its latest primary assessment. */
export async function listRecentTransactions(
  db: Database,
  workspaceId: string,
  options: { limit?: number } = {},
): Promise<TransactionWithAssessment[]> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 500);
  const { rows } = await db.query(
    `SELECT to_jsonb(f) AS fact, to_jsonb(a) AS assessment
     FROM transaction_facts f
     LEFT JOIN LATERAL (
       SELECT * FROM risk_assessments r
       WHERE r.workspace_id = f.workspace_id AND r.transaction_id = f.id AND r.mode = 'primary'
       ORDER BY r.recorded_at DESC, r.id
       LIMIT 1
     ) a ON true
     WHERE f.workspace_id = $1
     ORDER BY f.event_time DESC, f.id
     LIMIT $2`,
    [workspaceId, limit],
  );
  return rows.map(toTransactionWithAssessment);
}

export const REVIEW_QUEUE_LIMIT = 100;

/**
 * The review queue: transactions whose latest primary assessment says Review
 * or Block and that are in no case yet. A view over existing records, so
 * nothing extra is stored: linking a transaction to a case takes it out and
 * unlinking it puts it back. Block first, then the highest score; historical
 * rules scores use another scale, so they come after model scores.
 * `total` also counts what did not fit in `items`.
 */
export async function listReviewQueue(
  db: Database,
  workspaceId: string,
  limit = REVIEW_QUEUE_LIMIT,
): Promise<{ items: TransactionWithAssessment[]; total: number }> {
  const { rows } = await db.query(
    `SELECT to_jsonb(f) AS fact, to_jsonb(a) AS assessment, count(*) OVER ()::int AS total
     FROM transaction_facts f
     JOIN LATERAL (
       SELECT * FROM risk_assessments r
       WHERE r.workspace_id = f.workspace_id AND r.transaction_id = f.id AND r.mode = 'primary'
       ORDER BY r.recorded_at DESC, r.id
       LIMIT 1
     ) a ON a.decision IN ('Review', 'Block')
     WHERE f.workspace_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM case_transactions c WHERE c.workspace_id = f.workspace_id AND c.transaction_id = f.id
       )
     ORDER BY (a.decision = 'Block') DESC, (a.assessor_kind = 'model') DESC, a.score DESC, f.event_time DESC, f.id
     LIMIT $2`,
    [workspaceId, Math.min(Math.max(Math.trunc(limit), 1), 500)],
  );
  return { items: rows.map(toTransactionWithAssessment), total: rows.length ? num(rows[0].total) : 0 };
}

// ---------------------------------------------------------------------------
// Audit events
// ---------------------------------------------------------------------------

export async function appendAuditEvent(
  db: Database,
  input: Omit<AuditEvent, "id" | "occurredAt">,
): Promise<AuditEvent> {
  const event = AuditEventSchema.parse({ ...input, id: randomUUID(), occurredAt: new Date().toISOString() });
  const { rows } = await db.query(
    `INSERT INTO audit_events (id, workspace_id, actor_user_id, action, target_type, target_id, occurred_at, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      event.id, event.workspaceId, event.actorUserId, event.action, event.targetType, event.targetId,
      event.occurredAt, JSON.stringify(event.details),
    ],
  );
  const row = rows[0];
  return AuditEventSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    actorUserId: row.actor_user_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id ?? null,
    occurredAt: iso(row.occurred_at),
    details: json(row.details),
  });
}

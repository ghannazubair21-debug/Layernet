/**
 * Investigation cases (migration 0003, CaseEventSchema/InvestigationCaseSchema).
 *
 * Every change to a case is one database transaction that
 *   1. locks the case row (SELECT … FOR UPDATE), so concurrent changes queue,
 *   2. checks the change against the current state,
 *   3. writes the new state and the case_events row(s) that explain it, in
 *      order (case_events.seq gives the history a total order).
 * The event log is append-only; the case row is the current projection.
 *
 * All functions are scoped by workspaceId. Permission checks (case.create,
 * case.close, …) are the caller's job; checks that depend on the case's status
 * go through applyCaseChange's `authorize` option so they see the locked row.
 */
import { randomUUID } from "node:crypto";
import {
  CaseEventSchema,
  InvestigationCaseSchema,
  canTransitionCase,
  type CaseEvent,
  type InvestigationCase,
} from "@/lib/domain/contracts";
import type { Database, Row } from "./database";

type CaseStatus = InvestigationCase["status"];
type Disposition = NonNullable<InvestigationCase["disposition"]>;

/** A case operation that cannot be applied; `status` is the HTTP status to report. */
export class CaseError extends Error {
  constructor(
    readonly status: 404 | 409 | 422,
    message: string,
  ) {
    super(message);
    this.name = "CaseError";
  }
}

const iso = (value: unknown): string => (value instanceof Date ? value : new Date(String(value))).toISOString();
const isoOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : iso(value));
const json = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);

export interface CaseDetail {
  case: InvestigationCase;
  events: CaseEvent[];
}

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

function toCase(row: Row, transactionIds: string[]): InvestigationCase {
  return InvestigationCaseSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    status: row.status,
    transactionIds,
    assigneeUserId: row.assignee_user_id ?? null,
    openedBy: row.opened_by,
    openedAt: iso(row.opened_at),
    closedAt: isoOrNull(row.closed_at),
    disposition: row.disposition ?? null,
  });
}

function toEvent(row: Row): CaseEvent {
  return CaseEventSchema.parse({
    ...(json(row.payload) as object),
    id: row.id,
    workspaceId: row.workspace_id,
    caseId: row.case_id,
    actorUserId: row.actor_user_id,
    type: row.type,
    occurredAt: iso(row.occurred_at),
  });
}

type EventBody = { [K in CaseEvent["type"]]: Omit<Extract<CaseEvent, { type: K }>, "id" | "workspaceId" | "caseId" | "actorUserId" | "occurredAt"> }[CaseEvent["type"]];

async function appendEvent(
  tx: Database,
  base: { workspaceId: string; caseId: string; actorUserId: string; occurredAt: string },
  body: EventBody,
): Promise<CaseEvent> {
  const event = CaseEventSchema.parse({ ...body, ...base, id: randomUUID() });
  const { id, workspaceId, caseId, actorUserId, type, occurredAt, ...payload } = event;
  await tx.query(
    `INSERT INTO case_events (id, workspace_id, case_id, actor_user_id, type, occurred_at, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, workspaceId, caseId, actorUserId, type, occurredAt, JSON.stringify(payload)],
  );
  return event;
}

async function linkedTransactionIds(db: Database, workspaceId: string, caseId: string): Promise<string[]> {
  const { rows } = await db.query(
    "SELECT transaction_id FROM case_transactions WHERE workspace_id = $1 AND case_id = $2 ORDER BY link_seq",
    [workspaceId, caseId],
  );
  return rows.map((row) => String(row.transaction_id));
}

async function assertTransactionsInWorkspace(tx: Database, workspaceId: string, ids: readonly string[]): Promise<void> {
  const { rows } = await tx.query(
    "SELECT count(*)::int AS n FROM transaction_facts WHERE workspace_id = $1 AND id = ANY($2::uuid[])",
    [workspaceId, [...ids]],
  );
  // Another workspace's transaction is reported exactly like a missing one.
  if (rows[0].n !== new Set(ids).size) throw new CaseError(422, "One or more transactions were not found in this workspace.");
}

async function lockCase(tx: Database, workspaceId: string, caseId: string): Promise<Row> {
  const { rows } = await tx.query(
    "SELECT * FROM investigation_cases WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
    [workspaceId, caseId],
  );
  if (rows.length === 0) throw new CaseError(404, "Case not found.");
  return rows[0];
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getCase(db: Database, workspaceId: string, caseId: string): Promise<CaseDetail | null> {
  const { rows } = await db.query("SELECT * FROM investigation_cases WHERE workspace_id = $1 AND id = $2", [workspaceId, caseId]);
  if (rows.length === 0) return null;
  const events = await db.query(
    "SELECT * FROM case_events WHERE workspace_id = $1 AND case_id = $2 ORDER BY seq",
    [workspaceId, caseId],
  );
  return { case: toCase(rows[0], await linkedTransactionIds(db, workspaceId, caseId)), events: events.rows.map(toEvent) };
}

/** Most recently opened cases first, optionally filtered by status. */
export async function listCases(
  db: Database,
  workspaceId: string,
  options: { status?: CaseStatus; limit?: number } = {},
): Promise<InvestigationCase[]> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 200);
  const { rows } = await db.query(
    `SELECT c.*, coalesce(
       (SELECT jsonb_agg(ct.transaction_id ORDER BY ct.link_seq)
        FROM case_transactions ct WHERE ct.workspace_id = c.workspace_id AND ct.case_id = c.id), '[]'::jsonb) AS transaction_ids
     FROM investigation_cases c
     WHERE c.workspace_id = $1 AND ($2::text IS NULL OR c.status = $2)
     ORDER BY c.opened_at DESC, c.id
     LIMIT $3`,
    [workspaceId, options.status ?? null, limit],
  );
  return rows.map((row) => toCase(row, (json(row.transaction_ids) as unknown[]).map(String)));
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export interface Actor {
  workspaceId: string;
  actorUserId: string;
}

export async function openCase(
  db: Database,
  actor: Actor,
  input: { title: string; transactionIds: readonly string[] },
  now: Date = new Date(),
): Promise<CaseDetail> {
  const occurredAt = now.toISOString();
  const candidate = InvestigationCaseSchema.parse({
    id: randomUUID(),
    workspaceId: actor.workspaceId,
    title: input.title,
    status: "open",
    transactionIds: [...input.transactionIds],
    assigneeUserId: null,
    openedBy: actor.actorUserId,
    openedAt: occurredAt,
    closedAt: null,
    disposition: null,
  });
  await db.transaction(async (tx) => {
    await assertTransactionsInWorkspace(tx, candidate.workspaceId, candidate.transactionIds);
    await tx.query(
      `INSERT INTO investigation_cases (id, workspace_id, title, status, opened_by, opened_at)
       VALUES ($1, $2, $3, 'open', $4, $5)`,
      [candidate.id, candidate.workspaceId, candidate.title, candidate.openedBy, candidate.openedAt],
    );
    const base = { workspaceId: candidate.workspaceId, caseId: candidate.id, actorUserId: actor.actorUserId, occurredAt };
    await appendEvent(tx, base, { type: "case_opened", title: candidate.title });
    for (const transactionId of candidate.transactionIds) {
      await tx.query(
        "INSERT INTO case_transactions (workspace_id, case_id, transaction_id, linked_at) VALUES ($1, $2, $3, $4)",
        [candidate.workspaceId, candidate.id, transactionId, occurredAt],
      );
      await appendEvent(tx, base, { type: "transaction_linked", transactionId });
    }
  });
  return (await getCase(db, candidate.workspaceId, candidate.id))!;
}

/**
 * Records that AI assistance was used on a case and which of its transactions
 * were shared (D7). Only the provider, model and transaction ids are stored:
 * never the prompt or the reply. Must succeed before anything is sent to the
 * provider. Not reachable through the case events route, so it cannot be
 * forged or used to add other event types.
 */
export async function recordAiAssist(
  db: Database,
  actor: Actor,
  caseId: string,
  input: { provider: string; modelId: string; sharedTransactionIds: readonly string[] },
  now: Date = new Date(),
): Promise<CaseEvent> {
  return db.transaction(async (tx) => {
    await lockCase(tx, actor.workspaceId, caseId);
    const linked = new Set(await linkedTransactionIds(tx, actor.workspaceId, caseId));
    if (input.sharedTransactionIds.some((id) => !linked.has(id))) {
      throw new CaseError(422, "Only transactions linked to this case can be shared.");
    }
    return appendEvent(
      tx,
      { workspaceId: actor.workspaceId, caseId, actorUserId: actor.actorUserId, occurredAt: now.toISOString() },
      { type: "ai_assist_used", provider: input.provider, modelId: input.modelId, sharedTransactionIds: [...input.sharedTransactionIds] },
    );
  });
}

/** One requested change to an existing case. Closing uses `close`, never `status`. */
export type CaseChange =
  | { kind: "comment"; body: string }
  | { kind: "status"; to: Exclude<CaseStatus, "closed"> }
  | { kind: "assign"; assigneeUserId: string | null }
  | { kind: "close"; disposition: Disposition; rationale: string }
  | { kind: "link"; transactionId: string }
  | { kind: "unlink"; transactionId: string; reason: string };

export interface ApplyCaseChangeOptions {
  now?: Date;
  /**
   * Called with the case's status after the row is locked and before anything
   * is written; throw to refuse. Permission rules that depend on the status
   * (reopening a closed case) must be checked here, not on an earlier read,
   * or a concurrent change could slip between the check and the write.
   */
  authorize?: (lockedStatus: CaseStatus) => void;
}

export async function applyCaseChange(
  db: Database,
  actor: Actor,
  caseId: string,
  change: CaseChange,
  options: ApplyCaseChangeOptions = {},
): Promise<CaseDetail> {
  const occurredAt = (options.now ?? new Date()).toISOString();
  await db.transaction(async (tx) => {
    const row = await lockCase(tx, actor.workspaceId, caseId);
    const status = row.status as CaseStatus;
    options.authorize?.(status);
    const base = { workspaceId: actor.workspaceId, caseId, actorUserId: actor.actorUserId, occurredAt };
    const closed = status === "closed";

    switch (change.kind) {
      case "comment":
        await appendEvent(tx, base, { type: "comment_added", body: change.body });
        return;

      case "status": {
        if (change.to === status) throw new CaseError(409, `The case is already ${status}.`);
        if (!canTransitionCase(status, change.to)) throw new CaseError(409, `A case cannot move from ${status} to ${change.to}.`);
        // Reopening clears the current disposition; the case_closed event keeps it in history.
        await tx.query(
          `UPDATE investigation_cases SET status = $3, closed_at = NULL, disposition = NULL
           WHERE workspace_id = $1 AND id = $2`,
          [actor.workspaceId, caseId, change.to],
        );
        await appendEvent(tx, base, { type: "status_changed", from: status, to: change.to });
        return;
      }

      case "assign": {
        if (closed) throw new CaseError(409, "Reopen the case before reassigning it.");
        if (change.assigneeUserId !== null) {
          const member = await tx.query(
            "SELECT 1 FROM memberships WHERE workspace_id = $1 AND user_id = $2",
            [actor.workspaceId, change.assigneeUserId],
          );
          if (member.rows.length === 0) throw new CaseError(422, "The assignee is not a member of this workspace.");
        }
        if ((row.assignee_user_id ?? null) === change.assigneeUserId) throw new CaseError(409, "The case already has that assignee.");
        await tx.query(
          "UPDATE investigation_cases SET assignee_user_id = $3 WHERE workspace_id = $1 AND id = $2",
          [actor.workspaceId, caseId, change.assigneeUserId],
        );
        await appendEvent(tx, base, { type: "assignee_changed", assigneeUserId: change.assigneeUserId });
        return;
      }

      case "close": {
        if (!canTransitionCase(status, "closed")) throw new CaseError(409, `A case cannot be closed from ${status}.`);
        await tx.query(
          `UPDATE investigation_cases SET status = 'closed', closed_at = $3, disposition = $4
           WHERE workspace_id = $1 AND id = $2`,
          [actor.workspaceId, caseId, occurredAt, change.disposition],
        );
        await appendEvent(tx, base, { type: "case_closed", disposition: change.disposition, rationale: change.rationale });
        return;
      }

      case "link": {
        if (closed) throw new CaseError(409, "Reopen the case before changing its transactions.");
        await assertTransactionsInWorkspace(tx, actor.workspaceId, [change.transactionId]);
        const { rows } = await tx.query(
          `INSERT INTO case_transactions (workspace_id, case_id, transaction_id, linked_at)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING transaction_id`,
          [actor.workspaceId, caseId, change.transactionId, occurredAt],
        );
        if (rows.length === 0) throw new CaseError(409, "That transaction is already linked to this case.");
        await appendEvent(tx, base, { type: "transaction_linked", transactionId: change.transactionId });
        return;
      }

      case "unlink": {
        if (closed) throw new CaseError(409, "Reopen the case before changing its transactions.");
        const linked = await linkedTransactionIds(tx, actor.workspaceId, caseId);
        if (!linked.includes(change.transactionId)) throw new CaseError(404, "That transaction is not linked to this case.");
        if (linked.length === 1) throw new CaseError(409, "A case must keep at least one transaction.");
        await tx.query(
          "DELETE FROM case_transactions WHERE workspace_id = $1 AND case_id = $2 AND transaction_id = $3",
          [actor.workspaceId, caseId, change.transactionId],
        );
        await appendEvent(tx, base, { type: "transaction_unlinked", transactionId: change.transactionId, reason: change.reason });
        return;
      }
    }
  });
  return (await getCase(db, actor.workspaceId, caseId))!;
}

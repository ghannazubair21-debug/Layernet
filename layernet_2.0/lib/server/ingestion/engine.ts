/**
 * Batch processing engine. Runs inside ordinary server requests (started with
 * next/server `after()`); there is no separate worker service.
 *
 * Guarantees, all enforced by the database rather than by timing:
 *   - Lease: only the holder of an unexpired lease on a batch processes it.
 *     A lease that is not renewed (crashed or timed-out run) expires after
 *     LEASE_SECONDS and any later request can resume the batch.
 *   - Chunks: rows are processed CHUNK_SIZE at a time; each chunk is one
 *     database transaction that also renews the lease, so a run that stops
 *     part-way leaves every row either fully processed or still pending.
 *   - Order: rows are taken in (event_time, row_number) order, so the
 *     transactions of one account are recorded chronologically even when the
 *     file is not sorted.
 *   - No duplicates: facts are unique per (owner, transaction id); a retried
 *     row that was already saved is reported as a duplicate, never saved twice.
 *   - Scoring: every row is scored by prepareTransaction() in ingest.ts, the
 *     same function the single-transaction form uses.
 *   - Retries: a row that fails is retried up to MAX_ROW_ATTEMPTS times; then
 *     it is marked failed with a reason and can be re-queued by the user.
 */
import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@/lib/server/audit";
import type { Database } from "@/lib/server/db/database";
import {
  appendRiskAssessmentsBulk,
  findFactIdsBySourceIds,
  insertTransactionFactsBulk,
  type FactProvenance,
} from "@/lib/server/db/repository";
import { persistPrepared, prepareTransaction, type PreparedTransaction, type PseudonymisedInput } from "@/lib/server/transactions/ingest";
import type { BatchSource, BatchStatus, Issue } from "./batches";

export const CHUNK_SIZE = 250;
export const LEASE_SECONDS = 60;
export const MAX_ROW_ATTEMPTS = 3;
/** Leaves headroom below Vercel's default 300-second function limit. */
export const DEFAULT_TIME_BUDGET_MS = 240_000;

export class LeaseLostError extends Error {
  constructor() {
    super("The processing lease on this batch is no longer held.");
    this.name = "LeaseLostError";
  }
}

/** Test hook: return true to make processing of this row fail on this attempt. */
export type FailureInjector = (rowNumber: number, attempt: number) => boolean;

export type RunOptions = {
  timeBudgetMs?: number;
  chunkSize?: number;
  failureInjector?: FailureInjector;
  /** Called after each committed chunk (tests and measurements). */
  onChunk?: (info: { rows: number; mode: "bulk" | "row-by-row" }) => void;
};

export type RunOutcome =
  | { acquired: false }
  | { acquired: true; finished: boolean; processedRows: number; status: BatchStatus };

class InjectedFailure extends Error {
  constructor() {
    super("Injected processing failure.");
    this.name = "InjectedFailure";
  }
}

type PendingRow = { rowNumber: number; attempts: number; input: PseudonymisedInput };
type Lease = { batchId: string; token: string; ownerId: string; source: BatchSource; apiKeyId: string | null };

/** A safe error label for a row (error class and database code; never a message that could echo values). */
function errorLabel(error: unknown): string {
  const name = error instanceof Error ? error.name : "Error";
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  return `${name}${/^[0-9A-Z]{5}$/.test(code) ? ` (${code})` : ""}`.slice(0, 200);
}

async function acquireLease(db: Database, batchId: string): Promise<Lease | null> {
  const token = randomUUID();
  const { rows } = await db.query(
    `UPDATE ingestion_batches
     SET status = 'processing', lease_token = $2, lease_expires_at = now() + make_interval(secs => $3),
         started_at = coalesce(started_at, now())
     WHERE id = $1 AND status IN ('queued', 'processing') AND (lease_expires_at IS NULL OR lease_expires_at < now())
     RETURNING owner_id, source, api_key_id`,
    [batchId, token, LEASE_SECONDS],
  );
  const row = rows[0];
  if (!row) return null;
  return { batchId, token, ownerId: String(row.owner_id), source: String(row.source) as BatchSource, apiKeyId: row.api_key_id === null ? null : String(row.api_key_id) };
}

/** Renews the lease inside a chunk transaction; throws if another run has taken over. */
async function renewLease(tx: Database, lease: Lease): Promise<void> {
  const { rows } = await tx.query(
    `UPDATE ingestion_batches SET lease_expires_at = now() + make_interval(secs => $3)
     WHERE id = $1 AND lease_token = $2 AND status = 'processing' RETURNING id`,
    [lease.batchId, lease.token, LEASE_SECONDS],
  );
  if (rows.length === 0) throw new LeaseLostError();
}

async function releaseLease(db: Database, lease: Lease): Promise<void> {
  await db.query(
    "UPDATE ingestion_batches SET lease_token = NULL, lease_expires_at = NULL WHERE id = $1 AND lease_token = $2",
    [lease.batchId, lease.token],
  );
}

function provenanceFor(lease: Lease, rowNumber: number): FactProvenance {
  if (lease.source === "api") return { kind: "api", apiKeyId: lease.apiKeyId!, batchId: lease.batchId, rowNumber };
  return { kind: lease.source, enteredBy: lease.ownerId, batchId: lease.batchId, rowNumber };
}

/** Strictly increasing ingestion times, so rows of one chunk keep their processing order. */
function monotonicClock(): () => Date {
  let last = 0;
  return () => {
    last = Math.max(Date.now(), last + 1);
    return new Date(last);
  };
}

const DUPLICATE_ISSUE: Issue = {
  path: "sourceTransactionId",
  message: "A transaction with this ID was saved before this row was processed. Saved records are never overwritten.",
};

async function markRows(
  tx: Database,
  lease: Lease,
  updates: { rowNumber: number; status: "processed" | "duplicate"; transactionId: string; issues: Issue[] }[],
): Promise<void> {
  if (updates.length === 0) return;
  const { rows } = await tx.query(
    `UPDATE ingestion_rows r
     SET status = u.status, transaction_id = u.transaction_id, issues = u.issues, attempts = r.attempts + 1,
         last_error = NULL, processed_at = now()
     FROM jsonb_to_recordset($3::jsonb) AS u(row_number int, status text, transaction_id uuid, issues jsonb)
     WHERE r.batch_id = $1 AND r.owner_id = $2 AND r.row_number = u.row_number AND r.status = 'pending'
     RETURNING r.row_number`,
    [lease.batchId, lease.ownerId, JSON.stringify(updates.map((u) => ({ row_number: u.rowNumber, status: u.status, transaction_id: u.transactionId, issues: u.issues })))],
  );
  // Rows were selected as pending under this lease; anything else means a concurrent writer.
  if (rows.length !== updates.length) throw new LeaseLostError();
}

async function recordRowFailure(db: Database, lease: Lease, row: PendingRow, error: unknown): Promise<void> {
  const attempt = row.attempts + 1;
  const final = attempt >= MAX_ROW_ATTEMPTS;
  await db.query(
    `UPDATE ingestion_rows
     SET attempts = $3, last_error = $4, status = CASE WHEN $5 THEN 'failed' ELSE 'pending' END,
         issues = CASE WHEN $5 THEN $6::jsonb ELSE issues END
     WHERE batch_id = $1 AND row_number = $2 AND status = 'pending'`,
    [lease.batchId, row.rowNumber, attempt, errorLabel(error), final,
      JSON.stringify([{ path: "", message: `Processing failed after ${MAX_ROW_ATTEMPTS} attempts because of a server or database error. Retry the failed rows.` }])],
  );
}

/** Fast path: the whole chunk in one transaction with set-based statements. */
async function processChunkBulk(db: Database, lease: Lease, prepared: { row: PendingRow; prepared: PreparedTransaction }[], inject?: FailureInjector) {
  await db.transaction(async (tx) => {
    await renewLease(tx, lease);
    for (const { row } of prepared) if (inject?.(row.rowNumber, row.attempts + 1)) throw new InjectedFailure();
    const inserted = await insertTransactionFactsBulk(tx, prepared.map((p) => ({ fact: p.prepared.fact, provenance: provenanceFor(lease, p.row.rowNumber) })));
    await appendRiskAssessmentsBulk(tx, lease.ownerId, prepared.filter((p) => inserted.has(p.prepared.fact.id)).map((p) => p.prepared.assessment));
    const duplicates = prepared.filter((p) => !inserted.has(p.prepared.fact.id));
    const existing = await findFactIdsBySourceIds(tx, lease.ownerId, duplicates.map((p) => p.prepared.fact.sourceTransactionId));
    await markRows(tx, lease, prepared.map((p) =>
      inserted.has(p.prepared.fact.id)
        ? { rowNumber: p.row.rowNumber, status: "processed" as const, transactionId: p.prepared.fact.id, issues: [] }
        : { rowNumber: p.row.rowNumber, status: "duplicate" as const, transactionId: existing.get(p.prepared.fact.sourceTransactionId)!, issues: [DUPLICATE_ISSUE] },
    ));
  });
}

/** Slow path after a chunk failure: each row in its own transaction, through the single-transaction persist path. */
async function processRowsIndividually(
  db: Database,
  lease: Lease,
  prepared: { row: PendingRow; prepared: PreparedTransaction }[],
  inject?: FailureInjector,
): Promise<{ failures: number }> {
  let failures = 0;
  for (const { row, prepared: item } of prepared) {
    try {
      await db.transaction(async (tx) => {
        await renewLease(tx, lease);
        if (inject?.(row.rowNumber, row.attempts + 1)) throw new InjectedFailure();
        const result = await persistPrepared(tx, item, provenanceFor(lease, row.rowNumber));
        await markRows(tx, lease, [
          result.status === "created"
            ? { rowNumber: row.rowNumber, status: "processed", transactionId: result.fact.id, issues: [] }
            : { rowNumber: row.rowNumber, status: "duplicate", transactionId: result.existingId, issues: [DUPLICATE_ISSUE] },
        ]);
      });
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      failures += 1;
      await recordRowFailure(db, lease, row, error);
    }
  }
  return { failures };
}

async function finalize(db: Database, lease: Lease): Promise<BatchStatus> {
  return db.transaction(async (tx) => {
    await renewLease(tx, lease);
    const { rows } = await tx.query(
      `SELECT count(*) FILTER (WHERE status = 'invalid')::int AS invalid,
              count(*) FILTER (WHERE status = 'duplicate')::int AS duplicate,
              count(*) FILTER (WHERE status = 'processed')::int AS processed,
              count(*) FILTER (WHERE status = 'failed')::int AS failed,
              count(*) FILTER (WHERE input IS NOT NULL)::int AS eligible
       FROM ingestion_rows WHERE batch_id = $1`,
      [lease.batchId],
    );
    const c = { invalid: Number(rows[0].invalid), duplicate: Number(rows[0].duplicate), processed: Number(rows[0].processed), failed: Number(rows[0].failed), eligible: Number(rows[0].eligible) };
    let status: BatchStatus;
    let reason: string | null = null;
    if (c.eligible === 0) {
      status = "failed";
      reason = "No row passed validation, so nothing was processed.";
    } else if (c.processed === 0 && c.failed > 0) {
      status = "failed";
      reason = "Every accepted row failed during processing. Retry the failed rows.";
    } else if (c.failed > 0 || c.invalid > 0) {
      status = "partially_failed";
    } else {
      status = "completed";
    }
    await tx.query(
      `UPDATE ingestion_batches SET status = $3, failure_reason = $4, completed_at = now(), lease_token = NULL, lease_expires_at = NULL
       WHERE id = $1 AND lease_token = $2`,
      [lease.batchId, lease.token, status, reason],
    );
    await recordAuditEvent(tx, {
      ownerId: lease.ownerId,
      actor: { kind: "system" },
      action: "batch.completed",
      target: { kind: "batch", id: lease.batchId },
      details: { status, processed: c.processed, failed: c.failed, duplicates: c.duplicate, rejected: c.invalid },
    });
    return status;
  });
}

/**
 * Processes a queued (or interrupted) batch until it is finished or the time
 * budget is used. Safe to call concurrently and repeatedly: only one caller
 * gets the lease; the others return { acquired: false }.
 */
export async function runBatch(db: Database, batchId: string, options: RunOptions = {}): Promise<RunOutcome> {
  const lease = await acquireLease(db, batchId);
  if (!lease) return { acquired: false };
  const started = Date.now();
  const budget = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;
  const chunkSize = options.chunkSize ?? CHUNK_SIZE;
  const clock = monotonicClock();
  let processedRows = 0;

  try {
    while (true) {
      if (Date.now() - started > budget) {
        await releaseLease(db, lease);
        return { acquired: true, finished: false, processedRows, status: "processing" };
      }
      const { rows } = await db.query(
        `SELECT row_number, attempts, input FROM ingestion_rows
         WHERE batch_id = $1 AND status = 'pending'
         ORDER BY event_time, row_number LIMIT $2`,
        [batchId, chunkSize],
      );
      if (rows.length === 0) {
        const status = await finalize(db, lease);
        return { acquired: true, finished: true, processedRows, status };
      }
      const pending: PendingRow[] = rows.map((row) => ({
        rowNumber: Number(row.row_number),
        attempts: Number(row.attempts),
        input: (typeof row.input === "string" ? JSON.parse(row.input) : row.input) as PseudonymisedInput,
      }));
      const prepared = pending.map((row) => ({ row, prepared: prepareTransaction(lease.ownerId, row.input, clock()) }));

      let mode: "bulk" | "row-by-row" = "bulk";
      let failures = 0;
      try {
        await processChunkBulk(db, lease, prepared, options.failureInjector);
      } catch (error) {
        if (error instanceof LeaseLostError) throw error;
        mode = "row-by-row";
        ({ failures } = await processRowsIndividually(db, lease, prepared, options.failureInjector));
      }
      processedRows += prepared.length - failures;
      options.onChunk?.({ rows: prepared.length, mode });
      if (failures === prepared.length) {
        // Every row failed: likely a systemic problem (e.g. the database). Stop and let a later run resume.
        await releaseLease(db, lease);
        return { acquired: true, finished: false, processedRows, status: "processing" };
      }
    }
  } catch (error) {
    if (error instanceof LeaseLostError) return { acquired: true, finished: false, processedRows, status: "processing" };
    await releaseLease(db, lease).catch(() => undefined);
    throw error;
  }
}

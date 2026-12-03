/**
 * Bulk-ingestion batches: staging (validation, duplicate detection,
 * pseudonymisation), batch/row persistence and the read models used by the
 * batch pages and the external API. Every query is scoped by owner_id.
 */
import { randomUUID } from "node:crypto";
import type { ZodIssue } from "zod";
import type { RawRecord } from "@/lib/ingestion/parse";
import { BLOCK_THRESHOLD, REVIEW_THRESHOLD, riskForScore } from "@/lib/riskBands";
import type { RiskLevel, TransactionDecision } from "@/lib/types";
import type { Database, Row } from "@/lib/server/db/database";
import { pseudonymiseInput, type PseudonymisedInput } from "@/lib/server/transactions/ingest";
import { TransactionInputSchema } from "@/lib/validation/transaction";

export const BATCH_STATUSES = [
  "awaiting_confirmation", "queued", "processing", "completed", "partially_failed", "failed", "cancelled",
] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];
export const ROW_STATUSES = ["invalid", "duplicate", "pending", "processed", "failed"] as const;
export type RowStatus = (typeof ROW_STATUSES)[number];
export type BatchSource = "csv-upload" | "json-upload" | "api";
export type Issue = { path: string; message: string };

const MAX_ISSUES_PER_ROW = 10;
const ID_PATTERN = /^[A-Za-z0-9._:\-]{1,128}$/;
const INSERT_CHUNK = 1000;

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

export type StagedRow = {
  rowNumber: number;
  sourceTransactionId: string | null;
  eventTime: string | null;
  status: "invalid" | "duplicate" | "pending";
  input: PseudonymisedInput | null;
  issues: Issue[];
  transactionId: string | null;
};

function issueFrom(issue: ZodIssue): Issue {
  return { path: issue.path.join("."), message: issue.message.slice(0, 300) };
}

/** A well-formed ID from a rejected row, so its reasons can be matched to the source system. */
function recognisableId(value: Record<string, unknown> | null): string | null {
  const id = value?.sourceTransactionId;
  if (typeof id !== "string") return null;
  const trimmed = id.trim();
  return ID_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Validates every record with the single-transaction schema, marks duplicates
 * (within the file, then against already-saved transactions) and pseudonymises
 * account/device IDs of the valid rows. Nothing is scored or saved here.
 */
export async function stageRecords(
  db: Database,
  ownerId: string,
  records: RawRecord[],
  pseudonymKey: string | undefined,
): Promise<{ rows: StagedRow[]; notices: string[] }> {
  const notices = new Set<string>();
  const firstRowForId = new Map<string, number>();
  const rows: StagedRow[] = records.map((record) => {
    const base = { rowNumber: record.rowNumber, sourceTransactionId: recognisableId(record.value), eventTime: null, input: null, transactionId: null };
    if (record.value === null) return { ...base, status: "invalid", issues: record.issues.slice(0, MAX_ISSUES_PER_ROW) };
    const parsed = TransactionInputSchema.safeParse(record.value);
    const forbidden = new Set(record.issues.map((issue) => issue.path));
    const schemaIssues = parsed.success
      ? []
      : parsed.error.issues
          // A refused server-calculated key is already explained by the parser.
          .filter((issue) => !(issue.code === "unrecognized_keys" && issue.keys.every((key) => forbidden.has(key))))
          .map(issueFrom);
    const issues = [...record.issues, ...schemaIssues];
    if (!parsed.success || issues.length > 0) return { ...base, status: "invalid", issues: issues.slice(0, MAX_ISSUES_PER_ROW) };

    const id = parsed.data.sourceTransactionId;
    const first = firstRowForId.get(id);
    if (first !== undefined) {
      return {
        ...base,
        sourceTransactionId: id,
        status: "duplicate",
        issues: [{ path: "sourceTransactionId", message: `Duplicate of row ${first} in this batch. Only the first occurrence is processed.` }],
      };
    }
    firstRowForId.set(id, record.rowNumber);
    const pseudonymised = pseudonymiseInput(parsed.data, pseudonymKey);
    pseudonymised.notices.forEach((notice) => notices.add(notice));
    return { ...base, sourceTransactionId: id, eventTime: parsed.data.eventTime, status: "pending", input: pseudonymised.input, issues: [] };
  });

  // Already-saved IDs for this owner are duplicates: saved records are never overwritten.
  const pendingIds = rows.filter((row) => row.status === "pending").map((row) => row.sourceTransactionId!);
  const existing = new Map<string, string>();
  for (let start = 0; start < pendingIds.length; start += INSERT_CHUNK) {
    const { rows: found } = await db.query(
      `SELECT id, source_transaction_id FROM transaction_facts
       WHERE owner_id = $1 AND source_transaction_id IN (SELECT jsonb_array_elements_text($2::jsonb))`,
      [ownerId, JSON.stringify(pendingIds.slice(start, start + INSERT_CHUNK))],
    );
    for (const row of found) existing.set(String(row.source_transaction_id), String(row.id));
  }
  for (const row of rows) {
    const existingId = row.status === "pending" ? existing.get(row.sourceTransactionId!) : undefined;
    if (existingId) {
      row.status = "duplicate";
      row.input = null;
      row.eventTime = null;
      row.transactionId = existingId;
      row.issues = [{ path: "sourceTransactionId", message: "A transaction with this ID is already saved. Saved records are never overwritten." }];
    }
  }
  return { rows, notices: [...notices] };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export type NewBatch = {
  ownerId: string;
  source: BatchSource;
  apiKeyId: string | null;
  fileName: string | null;
  contentSha256: string;
  idempotencyKey: string | null;
  status: "awaiting_confirmation" | "queued";
  rows: StagedRow[];
  notices: string[];
};

export class IdempotencyConflictError extends Error {
  constructor(public readonly batchId: string) {
    super("This Idempotency-Key was already used with a different request body.");
    this.name = "IdempotencyConflictError";
  }
}

/** Stores the batch and all of its rows atomically. */
export async function createBatch(db: Database, batch: NewBatch): Promise<string> {
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO ingestion_batches (id, owner_id, source, api_key_id, file_name, content_sha256, idempotency_key, status, total_rows, notices, confirmed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, CASE WHEN $8 = 'queued' THEN now() END)`,
      [id, batch.ownerId, batch.source, batch.apiKeyId, batch.fileName, batch.contentSha256, batch.idempotencyKey, batch.status,
        batch.rows.length, JSON.stringify(batch.notices)],
    );
    for (let start = 0; start < batch.rows.length; start += INSERT_CHUNK) {
      const chunk = batch.rows.slice(start, start + INSERT_CHUNK).map((row) => ({
        row_number: row.rowNumber,
        source_transaction_id: row.sourceTransactionId,
        event_time: row.eventTime,
        status: row.status,
        input: row.input,
        issues: row.issues,
        transaction_id: row.transactionId,
      }));
      await tx.query(
        `INSERT INTO ingestion_rows (batch_id, owner_id, row_number, source_transaction_id, event_time, status, input, issues, transaction_id)
         SELECT $1, $2, r.row_number, r.source_transaction_id, r.event_time, r.status, r.input, coalesce(r.issues, '[]'::jsonb), r.transaction_id
         FROM jsonb_to_recordset($3::jsonb) AS r(row_number int, source_transaction_id text, event_time timestamptz, status text,
                                                input jsonb, issues jsonb, transaction_id uuid)`,
        [id, batch.ownerId, JSON.stringify(chunk)],
      );
    }
  });
  return id;
}

/** An API batch previously created with this idempotency key, if any. */
export async function findBatchByIdempotencyKey(
  db: Database,
  ownerId: string,
  key: string,
): Promise<{ id: string; contentSha256: string } | null> {
  const { rows } = await db.query(
    "SELECT id, content_sha256 FROM ingestion_batches WHERE owner_id = $1 AND idempotency_key = $2",
    [ownerId, key],
  );
  return rows[0] ? { id: String(rows[0].id), contentSha256: String(rows[0].content_sha256) } : null;
}

/** awaiting_confirmation → queued. Returns false if the batch is not awaiting confirmation. */
export async function confirmBatch(db: Database, ownerId: string, id: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE ingestion_batches SET status = 'queued', confirmed_at = now()
     WHERE owner_id = $1 AND id = $2 AND status = 'awaiting_confirmation' RETURNING id`,
    [ownerId, id],
  );
  return rows.length > 0;
}

/** awaiting_confirmation → cancelled. Nothing in a cancelled batch is ever processed. */
export async function cancelBatch(db: Database, ownerId: string, id: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE ingestion_batches SET status = 'cancelled', completed_at = now()
     WHERE owner_id = $1 AND id = $2 AND status = 'awaiting_confirmation' RETURNING id`,
    [ownerId, id],
  );
  return rows.length > 0;
}

/** Re-queues rows that failed during processing (not rejected or duplicate rows). Returns how many. */
export async function requeueFailedRows(db: Database, ownerId: string, id: string): Promise<number> {
  return db.transaction(async (tx) => {
    const batch = await tx.query(
      `SELECT id FROM ingestion_batches WHERE owner_id = $1 AND id = $2 AND status IN ('completed', 'partially_failed', 'failed') FOR UPDATE`,
      [ownerId, id],
    );
    if (batch.rows.length === 0) return 0;
    const { rows } = await tx.query(
      `UPDATE ingestion_rows SET status = 'pending', attempts = 0, last_error = NULL, issues = '[]'::jsonb
       WHERE owner_id = $1 AND batch_id = $2 AND status = 'failed' RETURNING row_number`,
      [ownerId, id],
    );
    if (rows.length > 0) {
      await tx.query(
        `UPDATE ingestion_batches SET status = 'queued', completed_at = NULL, failure_reason = NULL WHERE owner_id = $1 AND id = $2`,
        [ownerId, id],
      );
    }
    return rows.length;
  });
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export type BatchSummary = {
  id: string;
  source: BatchSource;
  apiKeyName: string | null;
  fileName: string | null;
  status: BatchStatus;
  createdAt: string;
  confirmedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  totalRows: number;
  counts: Record<RowStatus, number>;
  /** Rows accepted for processing (pending + processed + failed + duplicates found while processing). */
  eligibleRows: number;
  /** Eligible rows that are no longer pending. */
  doneRows: number;
  risk: { high: number; medium: number; low: number };
  notices: string[];
  failureReason: string | null;
  /** True while queued/processing with no live processing lease (it will be resumed). */
  stalled: boolean;
};

const iso = (value: unknown): string | null =>
  value === null || value === undefined ? null : (value instanceof Date ? value : new Date(String(value))).toISOString();
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

const SUMMARY_SELECT = `
  SELECT b.*, k.name AS api_key_name,
         (b.status IN ('queued', 'processing') AND (b.lease_expires_at IS NULL OR b.lease_expires_at < now())) AS stalled,
         c.*
  FROM ingestion_batches b
  LEFT JOIN api_keys k ON k.owner_id = b.owner_id AND k.id = b.api_key_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE r.status = 'invalid')::int   AS n_invalid,
           count(*) FILTER (WHERE r.status = 'duplicate')::int AS n_duplicate,
           count(*) FILTER (WHERE r.status = 'pending')::int   AS n_pending,
           count(*) FILTER (WHERE r.status = 'processed')::int AS n_processed,
           count(*) FILTER (WHERE r.status = 'failed')::int    AS n_failed,
           count(*) FILTER (WHERE r.input IS NOT NULL)::int    AS n_eligible,
           count(*) FILTER (WHERE s.score >= $2)::int AS n_high,
           count(*) FILTER (WHERE s.score >= $3 AND s.score < $2)::int AS n_medium,
           count(*) FILTER (WHERE s.score < $3)::int AS n_low
    FROM ingestion_rows r
    LEFT JOIN LATERAL (
      SELECT a.score FROM risk_assessments a
      WHERE r.status = 'processed' AND a.owner_id = r.owner_id AND a.transaction_id = r.transaction_id
      ORDER BY a.recorded_at DESC, a.id DESC LIMIT 1
    ) s ON true
    WHERE r.batch_id = b.id
  ) c ON true`;

function toSummary(row: Row): BatchSummary {
  const counts = {
    invalid: Number(row.n_invalid ?? 0),
    duplicate: Number(row.n_duplicate ?? 0),
    pending: Number(row.n_pending ?? 0),
    processed: Number(row.n_processed ?? 0),
    failed: Number(row.n_failed ?? 0),
  };
  const eligibleRows = Number(row.n_eligible ?? 0);
  return {
    id: String(row.id),
    source: String(row.source) as BatchSource,
    apiKeyName: row.api_key_name === null || row.api_key_name === undefined ? null : String(row.api_key_name),
    fileName: row.file_name === null ? null : String(row.file_name),
    status: String(row.status) as BatchStatus,
    createdAt: iso(row.created_at)!,
    confirmedAt: iso(row.confirmed_at),
    startedAt: iso(row.started_at),
    completedAt: iso(row.completed_at),
    totalRows: Number(row.total_rows),
    counts,
    eligibleRows,
    doneRows: eligibleRows - counts.pending,
    risk: { high: Number(row.n_high ?? 0), medium: Number(row.n_medium ?? 0), low: Number(row.n_low ?? 0) },
    notices: json<string[]>(row.notices),
    failureReason: row.failure_reason === null ? null : String(row.failure_reason),
    stalled: Boolean(row.stalled),
  };
}

export async function getBatch(db: Database, ownerId: string, id: string): Promise<BatchSummary | null> {
  const { rows } = await db.query(`${SUMMARY_SELECT} WHERE b.owner_id = $1 AND b.id = $4`, [ownerId, BLOCK_THRESHOLD, REVIEW_THRESHOLD, id]);
  return rows[0] ? toSummary(rows[0]) : null;
}

export async function listBatches(
  db: Database,
  ownerId: string,
  options: { status?: BatchStatus; limit?: number } = {},
): Promise<BatchSummary[]> {
  const { rows } = await db.query(
    `${SUMMARY_SELECT} WHERE b.owner_id = $1 AND ($4::text IS NULL OR b.status = $4) ORDER BY b.created_at DESC LIMIT $5`,
    [ownerId, BLOCK_THRESHOLD, REVIEW_THRESHOLD, options.status ?? null, options.limit ?? 50],
  );
  return rows.map(toSummary);
}

export type BatchRowView = {
  batchId: string;
  rowNumber: number;
  status: RowStatus;
  sourceTransactionId: string | null;
  eventTime: string | null;
  amount: number | null;
  currency: string | null;
  type: string | null;
  channel: string | null;
  location: string | null;
  hasAccountRef: boolean;
  issues: Issue[];
  /** The saved transaction (processed rows) or the already-saved one (duplicates). */
  transactionId: string | null;
  attempts: number;
  score: number | null;
  risk: RiskLevel | null;
  decision: TransactionDecision | null;
};

export type RowQuery = {
  batchId?: string;
  statuses?: RowStatus[];
  risk?: RiskLevel;
  type?: string;
  /** Already pseudonymised account reference. */
  accountRef?: string;
  /** Inclusive lower and exclusive upper bound on the event time (ISO). */
  from?: string;
  to?: string;
  sort?: "priority" | "row";
  limit?: number;
  offset?: number;
};

/** Batch rows with their (server-calculated) scores. "priority" puts the highest scores first. */
export async function queryBatchRows(db: Database, ownerId: string, query: RowQuery): Promise<{ items: BatchRowView[]; total: number }> {
  const params: unknown[] = [ownerId];
  const where = ["r.owner_id = $1"];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.batchId) where.push(`r.batch_id = ${add(query.batchId)}::uuid`);
  if (query.statuses?.length) where.push(`r.status IN (SELECT jsonb_array_elements_text(${add(JSON.stringify(query.statuses))}::jsonb))`);
  if (query.type) where.push(`r.input ->> 'type' = ${add(query.type)}`);
  if (query.accountRef) where.push(`r.input ->> 'accountRef' = ${add(query.accountRef)}`);
  if (query.from) where.push(`r.event_time >= ${add(query.from)}::timestamptz`);
  if (query.to) where.push(`r.event_time < ${add(query.to)}::timestamptz`);
  if (query.risk === "High") where.push(`s.score >= ${add(BLOCK_THRESHOLD)}`);
  if (query.risk === "Medium") where.push(`s.score >= ${add(REVIEW_THRESHOLD)} AND s.score < ${add(BLOCK_THRESHOLD)}`);
  if (query.risk === "Low") where.push(`s.score < ${add(REVIEW_THRESHOLD)}`);

  const from = `
    FROM ingestion_rows r
    LEFT JOIN LATERAL (
      SELECT a.score, a.decision FROM risk_assessments a
      WHERE r.status = 'processed' AND a.owner_id = r.owner_id AND a.transaction_id = r.transaction_id
      ORDER BY a.recorded_at DESC, a.id DESC LIMIT 1
    ) s ON true
    WHERE ${where.join(" AND ")}`;
  const order = query.sort === "row"
    ? "ORDER BY r.batch_id, r.row_number"
    : "ORDER BY s.score DESC NULLS LAST, r.event_time DESC NULLS LAST, r.batch_id, r.row_number";
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);

  const [page, count] = await Promise.all([
    db.query(
      `SELECT r.batch_id, r.row_number, r.status, r.source_transaction_id, r.event_time, r.input, r.issues, r.transaction_id,
              r.attempts, s.score, s.decision
       ${from} ${order} LIMIT ${limit} OFFSET ${offset}`,
      params,
    ),
    db.query(`SELECT count(*)::int AS n ${from}`, params),
  ]);
  return {
    total: Number(count.rows[0]?.n ?? 0),
    items: page.rows.map((row) => {
      const input = row.input === null ? null : json<PseudonymisedInput>(row.input);
      const score = row.score === null || row.score === undefined ? null : Number(row.score);
      return {
        batchId: String(row.batch_id),
        rowNumber: Number(row.row_number),
        status: String(row.status) as RowStatus,
        sourceTransactionId: row.source_transaction_id === null ? null : String(row.source_transaction_id),
        eventTime: iso(row.event_time),
        amount: input ? input.amount : null,
        currency: input ? input.currency : null,
        type: input ? input.type : null,
        channel: input ? input.channel : null,
        location: input ? input.location : null,
        hasAccountRef: Boolean(input?.accountRef),
        issues: json<Issue[]>(row.issues),
        transactionId: row.transaction_id === null ? null : String(row.transaction_id),
        attempts: Number(row.attempts),
        score,
        risk: score === null ? null : riskForScore(score),
        decision: row.decision === null || row.decision === undefined ? null : (String(row.decision) as TransactionDecision),
      };
    }),
  };
}

/**
 * Transaction and assessment persistence. Adapted from the main project's
 * lib/server/db/repository.ts with workspace tenancy replaced by per-user
 * ownership: every query is scoped by owner_id, so one user can never read or
 * reference another user's records.
 */
import type { Database, Row } from "./database";
import { riskForScore } from "@/lib/riskBands";
import type { RiskLevel, TransactionDecision } from "@/lib/types";

export const AMOUNT_DECIMAL_PLACES = 4;
/** numeric(20, 4) holds values below 10^16. */
export const MAX_STORABLE_AMOUNT = 1e16;

export class UnstorableAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnstorableAmountError";
  }
}

/**
 * A fact is immutable, so it must be stored exactly as given. Postgres would
 * silently round extra decimal places and reject huge values with a raw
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

export type TransactionFact = {
  id: string;
  ownerId: string;
  sourceTransactionId: string;
  eventTime: string;
  amount: number;
  currency: string;
  type: string;
  accountRef: string | null;
  channel: string | null;
  location: string | null;
  deviceRef: string | null;
  ingestedAt: string;
};

export type RiskAssessment = {
  id: string;
  transactionId: string;
  assessor: { kind: "rules"; name: string; version: string };
  featureSchemaVersion: string;
  inputSha256: string;
  score: number;
  scoreMin: number;
  scoreMax: number;
  scoreSemantics: "uncalibrated-heuristic";
  decision: TransactionDecision;
  factors: string[];
  limitations: string[];
  assessedAt: string;
  recordedAt: string;
};

/** The API's view of one saved transaction: the stored fact plus its rules assessment. */
export type SavedTransaction = {
  id: string;
  transactionId: string;
  eventTime: string;
  amount: number;
  currency: string;
  type: string;
  channel: string | null;
  location: string | null;
  /** Account/device ids are stored only as pseudonyms, which are never sent to the browser. */
  hasAccountRef: boolean;
  hasDeviceRef: boolean;
  ingestedAt: string;
  score: number;
  risk: RiskLevel;
  decision: TransactionDecision;
};

const iso = (value: unknown): string => (value instanceof Date ? value : new Date(String(value))).toISOString();
const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

function toFact(row: Row): TransactionFact {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    sourceTransactionId: String(row.source_transaction_id),
    eventTime: iso(row.event_time),
    amount: Number(row.amount),
    currency: String(row.currency),
    type: String(row.type),
    accountRef: text(row.account_ref),
    channel: text(row.channel),
    location: text(row.location),
    deviceRef: text(row.device_ref),
    ingestedAt: iso(row.ingested_at),
  };
}

function toAssessment(row: Row): RiskAssessment {
  return {
    id: String(row.id),
    transactionId: String(row.transaction_id),
    assessor: json(row.assessor),
    featureSchemaVersion: String(row.feature_schema_version),
    inputSha256: String(row.input_sha256),
    score: Number(row.score),
    scoreMin: Number(row.score_min),
    scoreMax: Number(row.score_max),
    scoreSemantics: "uncalibrated-heuristic",
    decision: String(row.decision) as TransactionDecision,
    factors: json<string[]>(row.factors),
    limitations: json<string[]>(row.limitations),
    assessedAt: iso(row.assessed_at),
    recordedAt: iso(row.recorded_at),
  };
}

export function toSavedTransaction(fact: TransactionFact, assessment: Pick<RiskAssessment, "score" | "decision">): SavedTransaction {
  return {
    id: fact.id,
    transactionId: fact.sourceTransactionId,
    eventTime: fact.eventTime,
    amount: fact.amount,
    currency: fact.currency,
    type: fact.type,
    channel: fact.channel,
    location: fact.location,
    hasAccountRef: fact.accountRef !== null,
    hasDeviceRef: fact.deviceRef !== null,
    ingestedAt: fact.ingestedAt,
    score: assessment.score,
    risk: riskForScore(assessment.score),
    decision: assessment.decision,
  };
}

export type InsertFactResult = { status: "inserted"; fact: TransactionFact } | { status: "duplicate"; existingId: string };

/** Where a fact came from. Stored with the fact; never accepted from the client. */
export type FactProvenance =
  | { kind: "manual-entry"; enteredBy: string }
  | { kind: "csv-upload" | "json-upload"; enteredBy: string; batchId: string; rowNumber: number }
  | { kind: "api"; apiKeyId: string; batchId: string; rowNumber: number };

/** Records an immutable fact. A repeated transaction id for the same owner is reported, never merged or overwritten. */
export async function insertTransactionFact(
  db: Database,
  fact: TransactionFact,
  provenance: FactProvenance = { kind: "manual-entry", enteredBy: fact.ownerId },
): Promise<InsertFactResult> {
  assertStorableAmount(fact.amount);
  const { rows } = await db.query(
    `INSERT INTO transaction_facts (
       id, owner_id, source_transaction_id, event_time, amount, currency, type,
       account_ref, channel, location, device_ref, provenance, ingested_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (owner_id, source_transaction_id) DO NOTHING
     RETURNING *`,
    [
      fact.id, fact.ownerId, fact.sourceTransactionId, fact.eventTime, fact.amount, fact.currency, fact.type,
      fact.accountRef, fact.channel, fact.location, fact.deviceRef,
      JSON.stringify(provenance), fact.ingestedAt,
    ],
  );
  if (rows.length > 0) return { status: "inserted", fact: toFact(rows[0]) };
  const existing = await db.query(
    "SELECT id FROM transaction_facts WHERE owner_id = $1 AND source_transaction_id = $2",
    [fact.ownerId, fact.sourceTransactionId],
  );
  return { status: "duplicate", existingId: String(existing.rows[0]?.id ?? "") };
}

export async function appendRiskAssessment(
  db: Database,
  ownerId: string,
  assessment: Omit<RiskAssessment, "recordedAt" | "scoreSemantics">,
): Promise<RiskAssessment> {
  const { rows } = await db.query(
    `INSERT INTO risk_assessments (
       id, owner_id, transaction_id, assessor_kind, assessor, feature_schema_version, input_sha256,
       score, score_min, score_max, score_semantics, decision, factors, limitations, assessed_at, recorded_at)
     VALUES ($1, $2, $3, 'rules', $4, $5, $6, $7, $8, $9, 'uncalibrated-heuristic', $10, $11, $12, $13, $13)
     RETURNING *`,
    [
      assessment.id, ownerId, assessment.transactionId, JSON.stringify(assessment.assessor), assessment.featureSchemaVersion,
      assessment.inputSha256, assessment.score, assessment.scoreMin, assessment.scoreMax, assessment.decision,
      JSON.stringify(assessment.factors), JSON.stringify(assessment.limitations), assessment.assessedAt,
    ],
  );
  return toAssessment(rows[0]);
}

/**
 * Bulk form of insertTransactionFact for batch processing: the same columns and
 * the same rule (a repeated transaction id is skipped, never overwritten), in
 * one statement. Returns the ids of the facts actually inserted.
 */
export async function insertTransactionFactsBulk(
  db: Database,
  items: { fact: TransactionFact; provenance: FactProvenance }[],
): Promise<Set<string>> {
  if (items.length === 0) return new Set();
  for (const { fact } of items) assertStorableAmount(fact.amount);
  const records = items.map(({ fact, provenance }) => ({
    id: fact.id, owner_id: fact.ownerId, source_transaction_id: fact.sourceTransactionId, event_time: fact.eventTime,
    amount: fact.amount, currency: fact.currency, type: fact.type, account_ref: fact.accountRef, channel: fact.channel,
    location: fact.location, device_ref: fact.deviceRef, provenance, ingested_at: fact.ingestedAt,
  }));
  const { rows } = await db.query(
    `INSERT INTO transaction_facts (
       id, owner_id, source_transaction_id, event_time, amount, currency, type,
       account_ref, channel, location, device_ref, provenance, ingested_at)
     SELECT id, owner_id, source_transaction_id, event_time, amount, currency, type,
            account_ref, channel, location, device_ref, provenance, ingested_at
     FROM jsonb_to_recordset($1::jsonb) AS r(
       id uuid, owner_id uuid, source_transaction_id text, event_time timestamptz, amount numeric, currency text, type text,
       account_ref text, channel text, location text, device_ref text, provenance jsonb, ingested_at timestamptz)
     ON CONFLICT (owner_id, source_transaction_id) DO NOTHING
     RETURNING id`,
    [JSON.stringify(records)],
  );
  return new Set(rows.map((row) => String(row.id)));
}

/** Bulk form of appendRiskAssessment (same columns; recorded_at = assessed_at). */
export async function appendRiskAssessmentsBulk(
  db: Database,
  ownerId: string,
  assessments: Omit<RiskAssessment, "recordedAt" | "scoreSemantics">[],
): Promise<void> {
  if (assessments.length === 0) return;
  const records = assessments.map((a) => ({
    id: a.id, transaction_id: a.transactionId, assessor: a.assessor, feature_schema_version: a.featureSchemaVersion,
    input_sha256: a.inputSha256, score: a.score, score_min: a.scoreMin, score_max: a.scoreMax, decision: a.decision,
    factors: a.factors, limitations: a.limitations, assessed_at: a.assessedAt,
  }));
  await db.query(
    `INSERT INTO risk_assessments (
       id, owner_id, transaction_id, assessor_kind, assessor, feature_schema_version, input_sha256,
       score, score_min, score_max, score_semantics, decision, factors, limitations, assessed_at, recorded_at)
     SELECT id, $1, transaction_id, 'rules', assessor, feature_schema_version, input_sha256,
            score, score_min, score_max, 'uncalibrated-heuristic', decision, factors, limitations, assessed_at, assessed_at
     FROM jsonb_to_recordset($2::jsonb) AS r(
       id uuid, transaction_id uuid, assessor jsonb, feature_schema_version text, input_sha256 text,
       score double precision, score_min double precision, score_max double precision, decision text,
       factors jsonb, limitations jsonb, assessed_at timestamptz)`,
    [ownerId, JSON.stringify(records)],
  );
}

/** Ids of already-saved facts for the given transaction ids. */
export async function findFactIdsBySourceIds(db: Database, ownerId: string, sourceIds: string[]): Promise<Map<string, string>> {
  if (sourceIds.length === 0) return new Map();
  const { rows } = await db.query(
    `SELECT id, source_transaction_id FROM transaction_facts
     WHERE owner_id = $1 AND source_transaction_id IN (SELECT jsonb_array_elements_text($2::jsonb))`,
    [ownerId, JSON.stringify(sourceIds)],
  );
  return new Map(rows.map((row) => [String(row.source_transaction_id), String(row.id)]));
}

const LATEST_ASSESSMENT_JOIN = `
  JOIN LATERAL (
    SELECT a.score, a.decision FROM risk_assessments a
    WHERE a.owner_id = f.owner_id AND a.transaction_id = f.id
    ORDER BY a.recorded_at DESC, a.id DESC LIMIT 1
  ) latest ON true`;

/** Most recent transactions first (by event time, then entry time), each with its latest assessment. */
export async function listTransactions(db: Database, ownerId: string, limit: number): Promise<SavedTransaction[]> {
  const { rows } = await db.query(
    `SELECT f.*, latest.score AS latest_score, latest.decision AS latest_decision
     FROM transaction_facts f ${LATEST_ASSESSMENT_JOIN}
     WHERE f.owner_id = $1
     ORDER BY f.event_time DESC, f.ingested_at DESC
     LIMIT $2`,
    [ownerId, limit],
  );
  return rows.map((row) =>
    toSavedTransaction(toFact(row), { score: Number(row.latest_score), decision: String(row.latest_decision) as TransactionDecision }),
  );
}

export async function countTransactions(db: Database, ownerId: string): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE owner_id = $1", [ownerId]);
  return Number(rows[0]?.n ?? 0);
}

export async function getTransactionFact(db: Database, ownerId: string, id: string): Promise<TransactionFact | null> {
  const { rows } = await db.query("SELECT * FROM transaction_facts WHERE owner_id = $1 AND id = $2", [ownerId, id]);
  return rows[0] ? toFact(rows[0]) : null;
}

export async function getLatestAssessment(db: Database, ownerId: string, transactionId: string): Promise<RiskAssessment | null> {
  const { rows } = await db.query(
    `SELECT * FROM risk_assessments WHERE owner_id = $1 AND transaction_id = $2
     ORDER BY recorded_at DESC, id DESC LIMIT 1`,
    [ownerId, transactionId],
  );
  return rows[0] ? toAssessment(rows[0]) : null;
}

/**
 * Point-in-time account history: facts of the same pseudonymised account whose
 * event happened strictly before `before` AND that were already recorded at
 * `knownAt` (normally the moment the transaction was assessed), oldest first.
 *
 * The second condition matters for back-dated arrivals: a record ingested later
 * with an earlier event time was not information available when this
 * transaction was assessed, so it is not shown as part of its history.
 */
export async function listPriorFactsForAccount(
  db: Database,
  ownerId: string,
  accountRef: string,
  before: string,
  knownAt: string,
): Promise<TransactionFact[]> {
  const { rows } = await db.query(
    `SELECT * FROM transaction_facts
     WHERE owner_id = $1 AND account_ref = $2 AND event_time < $3 AND ingested_at <= $4
     ORDER BY event_time ASC
     LIMIT 1000`,
    [ownerId, accountRef, before, knownAt],
  );
  return rows.map(toFact);
}

export type AnalyticsSummary = {
  total: number;
  averageScore: number | null;
  byDecision: Record<TransactionDecision, number>;
  byType: { label: string; value: number }[];
  byChannel: { label: string; value: number }[];
  byCurrency: { label: string; value: number }[];
  scoreBands: { label: string; value: number }[];
  /** Up to the 300 most recent analyses, for the score trend. */
  trend: { t: number; score: number; id: string }[];
  trendLimited: boolean;
};

const TREND_LIMIT = 300;

/** Aggregates over all of the owner's saved records, computed in SQL on the server. */
export async function summarizeTransactions(db: Database, ownerId: string): Promise<AnalyticsSummary> {
  const scored = `
    WITH scored AS (
      SELECT f.id, f.source_transaction_id, f.event_time, f.type, f.channel, f.currency, latest.score, latest.decision
      FROM transaction_facts f ${LATEST_ASSESSMENT_JOIN}
      WHERE f.owner_id = $1
    )`;
  const [totals, decisions, types, channels, currencies, bands, trend] = await Promise.all([
    db.query(`${scored} SELECT count(*)::int AS n, avg(score) AS mean FROM scored`, [ownerId]),
    db.query(`${scored} SELECT decision AS label, count(*)::int AS n FROM scored GROUP BY decision`, [ownerId]),
    db.query(`${scored} SELECT type AS label, count(*)::int AS n FROM scored GROUP BY type ORDER BY n DESC, label`, [ownerId]),
    db.query(`${scored} SELECT coalesce(channel, 'Not recorded') AS label, count(*)::int AS n FROM scored GROUP BY 1 ORDER BY n DESC, label`, [ownerId]),
    db.query(`${scored} SELECT currency AS label, count(*)::int AS n FROM scored GROUP BY currency ORDER BY n DESC, label`, [ownerId]),
    db.query(
      `${scored} SELECT least(floor(score / 20), 4)::int AS band, count(*)::int AS n FROM scored GROUP BY 1 ORDER BY 1`,
      [ownerId],
    ),
    db.query(`${scored} SELECT source_transaction_id, event_time, score FROM scored ORDER BY event_time DESC LIMIT ${TREND_LIMIT + 1}`, [ownerId]),
  ]);
  const total = Number(totals.rows[0]?.n ?? 0);
  const mean = totals.rows[0]?.mean;
  const byDecision: Record<TransactionDecision, number> = { Clear: 0, Review: 0, Block: 0 };
  for (const row of decisions.rows) byDecision[String(row.label) as TransactionDecision] = Number(row.n);
  const pairs = (rows: Row[]) => rows.map((row) => ({ label: String(row.label), value: Number(row.n) }));
  const bandLabels = ["0–19", "20–39", "40–59", "60–79", "80–100"];
  const bandCounts = new Map(bands.rows.map((row) => [Number(row.band), Number(row.n)]));
  return {
    total,
    averageScore: total > 0 && mean !== null && mean !== undefined ? Math.round(Number(mean) * 10) / 10 : null,
    byDecision,
    byType: pairs(types.rows),
    byChannel: pairs(channels.rows),
    byCurrency: pairs(currencies.rows),
    scoreBands: bandLabels.map((label, index) => ({ label, value: bandCounts.get(index) ?? 0 })),
    trend: trend.rows.slice(0, TREND_LIMIT).map((row) => ({
      t: Date.parse(iso(row.event_time)),
      score: Number(row.score),
      id: String(row.source_transaction_id),
    })),
    trendLimited: trend.rows.length > TREND_LIMIT,
  };
}

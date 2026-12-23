/**
 * Server side of a CSV upload. The browser reads the file; each request
 * carries one batch of its rows and is treated as untrusted:
 *
 * - every row is validated with the same schema as a manually entered
 *   transaction, so a client can never send a score, decision or provenance;
 * - account and device references are pseudonymized (D4);
 * - a transaction id already in the workspace is skipped, never overwritten,
 *   so sending the same file again is safe;
 * - rows are scored by the deployed Transformer in event-time order, after the
 *   whole batch is stored, through the same assessWithModel as manual entry.
 *   A row outside the model's contract (currency, type, channel, no account)
 *   is stored without a score and its reasons are returned;
 * - facts, assessments and one `data.imported` audit event are written in one
 *   database transaction: all of it or none of it.
 */
import { randomUUID } from "node:crypto";
import type { TransactionFact } from "@/lib/domain/contracts";
import { UPLOAD_BATCH_ROWS } from "@/lib/csv/transactionCsv";
import type { Database } from "@/lib/server/db/database";
import {
  appendAuditEvent,
  appendRiskAssessment,
  assertStorableAmount,
  insertTransactionFact,
  UnstorableAmountError,
} from "@/lib/server/db/repository";
import { assessWithModel } from "@/lib/server/ml/modelAssessment";
import { loadActiveModel, type ModelLoadResult } from "@/lib/server/ml/modelRegistry";
import { toFact, TransactionInputSchema } from "./ingest";

export type UploadRowResult = { index: number; sourceTransactionId: string | null } & (
  | { status: "scored"; transactionId: string; decision: "Clear" | "Review" | "Block"; score: number }
  | { status: "unscored"; transactionId: string; reasons: string[] }
  | { status: "duplicate" }
  | { status: "rejected"; reasons: string[] }
);

export interface UploadOutcome {
  uploadBatchId: string;
  /** One result per received row, in request order. */
  results: UploadRowResult[];
  /** Account/device references dropped because no pseudonymization key is configured. */
  referencesDropped: number;
}

export class UploadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRequestError";
  }
}

function sourceIdOf(value: unknown): string | null {
  const id = typeof value === "object" && value !== null ? (value as Record<string, unknown>).sourceTransactionId : null;
  return typeof id === "string" ? id.slice(0, 128) : null;
}

export async function uploadTransactions(
  db: Database,
  context: { workspaceId: string; userId: string },
  records: unknown,
  options: { pseudonymKey?: string; now?: Date; model?: ModelLoadResult } = {},
): Promise<UploadOutcome> {
  if (!Array.isArray(records) || records.length === 0) throw new UploadRequestError("records must be a non-empty array.");
  if (records.length > UPLOAD_BATCH_ROWS) throw new UploadRequestError(`Send at most ${UPLOAD_BATCH_ROWS} records per request.`);

  const now = options.now ?? new Date();
  const uploadBatchId = randomUUID();
  const provenance = { kind: "csv-upload" as const, uploadedBy: context.userId, uploadBatchId };
  const key = options.pseudonymKey ?? process.env.LAYERNET_PSEUDONYM_KEY;
  const results = new Array<UploadRowResult>(records.length);
  const valid: Array<{ index: number; fact: TransactionFact; dropped: number }> = [];

  records.forEach((value, index) => {
    const reject = (reasons: string[]) => {
      results[index] = { index, sourceTransactionId: sourceIdOf(value), status: "rejected", reasons };
    };
    const parsed = TransactionInputSchema.safeParse(value);
    if (!parsed.success) {
      reject(parsed.error.issues.slice(0, 10).map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message)));
      return;
    }
    try {
      assertStorableAmount(parsed.data.amount);
    } catch (error) {
      if (!(error instanceof UnstorableAmountError)) throw error;
      reject([error.message]);
      return;
    }
    let dropped = 0;
    const fact = toFact(parsed.data, { workspaceId: context.workspaceId, provenance, key, now }, () => {
      dropped += 1;
    });
    valid.push({ index, fact, dropped });
  });

  const loaded = options.model ?? (await loadActiveModel());
  let referencesDropped = 0;
  await db.transaction(async (tx) => {
    const stored: Array<{ index: number; fact: TransactionFact }> = [];
    for (const { index, fact, dropped } of valid) {
      const inserted = await insertTransactionFact(tx, fact);
      if (inserted.status === "duplicate") {
        results[index] = { index, sourceTransactionId: fact.sourceTransactionId, status: "duplicate" };
        continue;
      }
      referencesDropped += dropped;
      stored.push({ index, fact: inserted.fact });
    }
    stored.sort((a, b) => Date.parse(a.fact.eventTime) - Date.parse(b.fact.eventTime));
    for (const { index, fact } of stored) {
      const base = { index, sourceTransactionId: fact.sourceTransactionId, transactionId: fact.id };
      const outcome = await assessWithModel(tx, fact, loaded, now);
      if (outcome.status === "unavailable") {
        results[index] = { ...base, status: "unscored", reasons: outcome.reasons };
        continue;
      }
      const assessment = await appendRiskAssessment(tx, outcome.assessment);
      results[index] = { ...base, status: "scored", decision: assessment.decision, score: assessment.score };
    }
    const count = (status: UploadRowResult["status"]) => results.filter((result) => result.status === status).length;
    await appendAuditEvent(tx, {
      workspaceId: context.workspaceId,
      actorUserId: context.userId,
      action: "data.imported",
      targetType: "upload_batch",
      targetId: uploadBatchId,
      details: {
        source: "csv-upload",
        received: records.length,
        scored: count("scored"),
        unscored: count("unscored"),
        duplicates: count("duplicate"),
        rejected: count("rejected"),
        referencesDropped,
      },
    });
  });
  return { uploadBatchId, results, referencesDropped };
}

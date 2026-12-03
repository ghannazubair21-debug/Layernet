/**
 * Batch creation shared by browser uploads and the external API: parse →
 * stage (validate, de-duplicate, pseudonymise) → store → audit.
 */
import { createHash } from "node:crypto";
import type { AuditActor } from "@/lib/server/audit";
import { recordAuditEvent } from "@/lib/server/audit";
import type { Database } from "@/lib/server/db/database";
import { parseUpload, recordsFromJsonValue, type ParseResult } from "@/lib/ingestion/parse";
import type { UploadFormat } from "@/lib/ingestion/spec";
import { usablePseudonymKey } from "@/lib/server/transactions/ingest";
import { createBatch, findBatchByIdempotencyKey, stageRecords, type BatchSource } from "./batches";

export type CreateBatchResult =
  | { ok: true; batchId: string; replayed: boolean }
  | { ok: false; status: 409 | 422; error: string; batchId?: string };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code === "23505";

async function storeBatch(
  db: Database,
  args: {
    ownerId: string;
    actor: AuditActor;
    source: BatchSource;
    apiKeyId: string | null;
    fileName: string | null;
    contentSha256: string;
    idempotencyKey: string | null;
    parsed: ParseResult;
    autoConfirm: boolean;
  },
): Promise<CreateBatchResult> {
  if (!args.parsed.ok) return { ok: false, status: 422, error: args.parsed.error };
  const staged = await stageRecords(db, args.ownerId, args.parsed.records, usablePseudonymKey());
  const batchId = await createBatch(db, {
    ownerId: args.ownerId,
    source: args.source,
    apiKeyId: args.apiKeyId,
    fileName: args.fileName,
    contentSha256: args.contentSha256,
    idempotencyKey: args.idempotencyKey,
    status: args.autoConfirm ? "queued" : "awaiting_confirmation",
    rows: staged.rows,
    notices: staged.notices,
  });
  const count = (status: string) => staged.rows.filter((row) => row.status === status).length;
  await recordAuditEvent(db, {
    ownerId: args.ownerId,
    actor: args.actor,
    action: args.source === "api" ? "api.batch_submitted" : "batch.uploaded",
    target: { kind: "batch", id: batchId },
    details: { source: args.source, rows: staged.rows.length, accepted: count("pending"), rejected: count("invalid"), duplicates: count("duplicate") },
  });
  return { ok: true, batchId, replayed: false };
}

/** A browser upload: stored for preview, processed only after explicit confirmation. */
export async function createUploadBatch(
  db: Database,
  args: { ownerId: string; userId: string; format: UploadFormat; text: string; fileName: string | null },
): Promise<CreateBatchResult> {
  return storeBatch(db, {
    ownerId: args.ownerId,
    actor: { kind: "user", id: args.userId },
    source: args.format === "csv" ? "csv-upload" : "json-upload",
    apiKeyId: null,
    fileName: args.fileName,
    contentSha256: sha256(args.text),
    idempotencyKey: null,
    parsed: parseUpload(args.text, args.format),
    autoConfirm: false,
  });
}

/**
 * An external API submission: queued immediately (the caller is a system, not
 * a person reviewing a preview). The same Idempotency-Key with the same body
 * returns the original batch; with a different body it is refused.
 */
export async function createApiBatch(
  db: Database,
  args: { ownerId: string; apiKeyId: string; idempotencyKey: string; bodyText: string; body: unknown },
): Promise<CreateBatchResult> {
  const contentSha256 = sha256(args.bodyText);
  const replay = async (): Promise<CreateBatchResult | null> => {
    const existing = await findBatchByIdempotencyKey(db, args.ownerId, args.idempotencyKey);
    if (!existing) return null;
    if (existing.contentSha256 !== contentSha256) {
      return { ok: false, status: 409, error: "This Idempotency-Key was already used with a different request body. Use a new key for a new batch.", batchId: existing.id };
    }
    await recordAuditEvent(db, {
      ownerId: args.ownerId,
      actor: { kind: "api-key", id: args.apiKeyId },
      action: "api.idempotent_replay",
      target: { kind: "batch", id: existing.id },
    });
    return { ok: true, batchId: existing.id, replayed: true };
  };

  const earlier = await replay();
  if (earlier) return earlier;
  try {
    return await storeBatch(db, {
      ownerId: args.ownerId,
      actor: { kind: "api-key", id: args.apiKeyId },
      source: "api",
      apiKeyId: args.apiKeyId,
      fileName: null,
      contentSha256,
      idempotencyKey: args.idempotencyKey,
      parsed: recordsFromJsonValue(args.body),
      autoConfirm: true,
    });
  } catch (error) {
    // A concurrent request with the same key won the race: answer as a replay.
    if (isUniqueViolation(error)) {
      const raced = await replay();
      if (raced) return raced;
    }
    throw error;
  }
}

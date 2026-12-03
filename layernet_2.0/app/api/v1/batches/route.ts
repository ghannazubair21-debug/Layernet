import { MAX_UPLOAD_BYTES } from "@/lib/ingestion/spec";
import { getBatch, queryBatchRows } from "@/lib/server/ingestion/batches";
import { scheduleBatchProcessing } from "@/lib/server/ingestion/scheduler";
import { createApiBatch } from "@/lib/server/ingestion/service";
import { RATE_POLICIES } from "@/lib/server/limits/rateLimit";
import { apiBatch, apiError, apiFailure, apiJson, beginApiRequest } from "@/lib/server/http/externalApi";
import { readBoundedText } from "@/lib/server/http/readBoundedText";

export const maxDuration = 300;

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:\-]{1,200}$/;

/**
 * External ingestion: submit up to 10,000 transactions as one batch.
 *
 *   POST /api/v1/batches
 *   Authorization: Bearer <API key with ingest:write>
 *   Idempotency-Key: <unique key per batch, reused only for retries of the same body>
 *   Content-Type: application/json
 *   { "transactions": [ { ...same fields as the upload template... } ] }
 *
 * 202: batch accepted and queued (rows that failed validation are listed in
 * `rejectedRows`); 200 with Idempotent-Replayed: true for a retried request.
 * Scores are always calculated by LayerNet; a supplied score is refused.
 */
export async function POST(request: Request) {
  const begun = await beginApiRequest(request, "ingest:write", RATE_POLICIES.apiWrite);
  if (!begun.ok) return begun.response;
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
    return apiError(400, "idempotency_key_required", "Send an Idempotency-Key header (1–200 letters, numbers, dots, dashes, colons or underscores), unique per batch.");
  }
  try {
    const body = await readBoundedText(request, { maxBytes: MAX_UPLOAD_BYTES, allowedTypes: ["application/json"] });
    if (!body.ok) return apiError(body.status, body.status === 413 ? "payload_too_large" : body.status === 415 ? "unsupported_media_type" : "invalid_body", body.error);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      return apiError(400, "invalid_json", "The request body is not valid JSON.");
    }
    const result = await createApiBatch(begun.db, {
      ownerId: begun.principal.ownerId,
      apiKeyId: begun.principal.keyId,
      idempotencyKey,
      bodyText: body.text,
      body: parsed,
    });
    if (!result.ok) {
      return apiError(result.status, result.status === 409 ? "idempotency_key_reused" : "invalid_batch", result.error, result.batchId ? { batchId: result.batchId } : {});
    }
    const batch = await getBatch(begun.db, begun.principal.ownerId, result.batchId);
    if (!batch) throw new Error("Batch missing after creation.");
    if (batch.status === "queued" || batch.stalled) scheduleBatchProcessing(batch.id);
    const rejected = await queryBatchRows(begun.db, begun.principal.ownerId, { batchId: batch.id, statuses: ["invalid", "duplicate"], sort: "row", limit: 100 });
    return apiJson(
      {
        batch: apiBatch(batch),
        rejectedRows: rejected.items.map((row) => ({ row: row.rowNumber, sourceTransactionId: row.sourceTransactionId, status: row.status, issues: row.issues })),
        rejectedRowsTruncated: rejected.total > rejected.items.length,
      },
      result.replayed ? 200 : 202,
      result.replayed ? { "Idempotent-Replayed": "true" } : { Location: `/api/v1/batches/${batch.id}` },
    );
  } catch (error) {
    return apiFailure(error, "batches");
  }
}

import { MAX_UPLOAD_BYTES, detectFormat } from "@/lib/ingestion/spec";
import { BATCH_STATUSES, getBatch, listBatches, type BatchStatus } from "@/lib/server/ingestion/batches";
import { createUploadBatch } from "@/lib/server/ingestion/service";
import { consumeRateLimit, RATE_POLICIES } from "@/lib/server/limits/rateLimit";
import { readBoundedText } from "@/lib/server/http/readBoundedText";
import { beginAuthenticated, errorResponse, jsonResponse } from "@/lib/server/http/responses";

/** The signed-in user's batches, newest first. */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const status = new URL(request.url).searchParams.get("status");
  if (status && !(BATCH_STATUSES as readonly string[]).includes(status)) {
    return jsonResponse({ error: `status must be one of: ${BATCH_STATUSES.join(", ")}.` }, 400);
  }
  try {
    return jsonResponse({ items: await listBatches(begun.db, begun.user.id, { status: (status as BatchStatus) || undefined, limit: 100 }) });
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

/**
 * Uploads a CSV or JSON file (sent as the raw request body). The file is
 * parsed and every row validated, de-duplicated and pseudonymised; the batch is
 * stored as "awaiting_confirmation". Nothing is scored or saved as a
 * transaction until the user confirms.
 *
 * Headers: Content-Type text/csv or application/json; X-File-Name (URI-encoded).
 */
export async function POST(request: Request) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  try {
    const limit = await consumeRateLimit(begun.db, RATE_POLICIES.upload, begun.user.id);
    if (!limit.allowed) {
      return jsonResponse({ error: `Upload limit reached. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.` }, 429, { "Retry-After": String(limit.retryAfterSeconds) });
    }
    let fileName: string | null = null;
    const rawName = request.headers.get("x-file-name");
    if (rawName) {
      try {
        fileName = decodeURIComponent(rawName).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || null;
      } catch {
        return jsonResponse({ error: "X-File-Name is not correctly encoded." }, 400);
      }
    }
    const format = detectFormat(fileName, request.headers.get("content-type"));
    if (!format) return jsonResponse({ error: "Upload a .csv or .json file." }, 415);
    const body = await readBoundedText(request, { maxBytes: MAX_UPLOAD_BYTES, allowedTypes: ["text/csv", "application/json"] });
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const result = await createUploadBatch(begun.db, { ownerId: begun.user.id, userId: begun.user.id, format, text: body.text, fileName });
    if (!result.ok) return jsonResponse({ error: result.error }, result.status);
    return jsonResponse({ batch: await getBatch(begun.db, begun.user.id, result.batchId) }, 201);
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

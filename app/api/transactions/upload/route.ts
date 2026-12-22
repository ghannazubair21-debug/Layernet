import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { UploadRequestError, uploadTransactions } from "@/lib/server/transactions/csvUpload";

/** A full batch with every field at its longest stays below this. */
const MAX_UPLOAD_BODY_BYTES = 128 * 1024;

/**
 * Saves and scores one batch of rows from a CSV file. Needs the same rights
 * as recording a single transaction. Returns one result per row: scored,
 * saved without a score (with the reasons), already saved, or rejected.
 */
export async function POST(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.create", "assessment.create"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readBoundedJson(request, MAX_UPLOAD_BODY_BYTES);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const records = typeof body.value === "object" && body.value !== null ? (body.value as { records?: unknown }).records : undefined;
    return jsonResponse(await uploadTransactions(db, { workspaceId: access.workspace.id, userId: access.user.id }, records), 201);
  } catch (error) {
    if (error instanceof UploadRequestError) return jsonResponse({ error: error.message }, 422);
    return recordsErrorResponse(error, "uploads");
  } finally {
    await release();
  }
}

import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { ImportRequestError, importLegacyRecords } from "@/lib/server/transactions/legacyImport";

/** One batch of up to 200 local records is far below this; anything larger is not a genuine import. */
const MAX_IMPORT_BODY_BYTES = 512 * 1024;

/**
 * Imports one batch of browser-local history the user has reviewed and
 * confirmed (admin: data.import). Returns the batch id and what was imported,
 * skipped as a duplicate, or rejected with a reason. The browser copy is not
 * touched by this route.
 */
export async function POST(request: Request) {
  const begun = await beginRecordsRequest(request, ["data.import"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readBoundedJson(request, MAX_IMPORT_BODY_BYTES);
    if (!body.ok) return jsonResponse({ error: body.error }, body.status);
    const records = typeof body.value === "object" && body.value !== null ? (body.value as { records?: unknown }).records : undefined;
    const outcome = await importLegacyRecords(db, { workspaceId: access.workspace.id, userId: access.user.id }, records);
    return jsonResponse(outcome, 201);
  } catch (error) {
    if (error instanceof ImportRequestError) return jsonResponse({ error: error.message }, 422);
    return recordsErrorResponse(error, "imports");
  } finally {
    await release();
  }
}

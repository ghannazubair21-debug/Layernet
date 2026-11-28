import { listRecentTransactions } from "@/lib/server/db/repository";
import {
  beginRecordsRequest,
  jsonResponse,
  readRecordBody,
  recordsErrorResponse,
} from "@/lib/server/api/records";
import { explainRecordedTransaction } from "@/lib/server/transactions/analysis";
import { ingestManualTransaction } from "@/lib/server/transactions/ingest";

/** Recent transactions in the caller's workspace, each with its latest primary assessment. */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.read", "assessment.read"], { write: false });
  if (!begun.ok) return begun.response;
  const limitParam = new URL(request.url).searchParams.get("limit");
  const limit = limitParam === null ? 50 : Number(limitParam);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return jsonResponse({ error: "limit must be an integer from 1 to 500." }, 400);
  try {
    const items = await listRecentTransactions(begun.value.db, begun.value.access.workspace.id, { limit });
    return jsonResponse({ workspaceId: begun.value.access.workspace.id, items });
  } catch (error) {
    return recordsErrorResponse(error, "transactions");
  }
}

/**
 * Records one manually entered transaction and scores it on the server with the
 * rules baseline. 201 with the stored fact and assessment; 409 if the source id
 * already exists in this workspace (nothing is overwritten).
 */
export async function POST(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.create", "assessment.create"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const result = await ingestManualTransaction(db, { workspaceId: access.workspace.id, userId: access.user.id }, body.value);
    if (result.status === "duplicate") {
      return jsonResponse({ error: "A transaction with this id already exists in this workspace.", existingId: result.existingId }, 409);
    }
    // The record is already committed; an explanation failure must not turn that into an error response.
    let analysis = null;
    const notices = [...result.notices];
    try {
      analysis = await explainRecordedTransaction(db, result.fact);
    } catch {
      console.error("[layernet:transactions] explanation unavailable after a successful write.");
      notices.push("The transaction was saved, but its explanation could not be loaded. Open it from History.");
    }
    return jsonResponse({ fact: result.fact, assessment: result.assessment, analysis, notices }, 201);
  } catch (error) {
    return recordsErrorResponse(error, "transactions");
  } finally {
    await release();
  }
}

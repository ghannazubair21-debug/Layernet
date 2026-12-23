import { forList } from "@/lib/assessmentView";
import { listRecentTransactions } from "@/lib/server/db/repository";
import {
  beginRecordsRequest,
  jsonResponse,
  readRecordBody,
  recordsErrorResponse,
} from "@/lib/server/api/records";
import { unscoredReasons } from "@/lib/server/ml/modelAssessment";
import { loadActiveModel } from "@/lib/server/ml/modelRegistry";
import { ingestManualTransaction } from "@/lib/server/transactions/ingest";

/**
 * Recent transactions in the caller's workspace, each with its latest primary
 * assessment (see forList for what the list leaves out). A transaction without one carries `modelStatus` saying why the
 * model did not score it.
 */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.read", "assessment.read"], { write: false });
  if (!begun.ok) return begun.response;
  const limitParam = new URL(request.url).searchParams.get("limit");
  const limit = limitParam === null ? 50 : Number(limitParam);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return jsonResponse({ error: "limit must be an integer from 1 to 500." }, 400);
  try {
    const items = await listRecentTransactions(begun.value.db, begun.value.access.workspace.id, { limit });
    const loaded = items.some((item) => item.latestPrimaryAssessment === null) ? await loadActiveModel() : null;
    return jsonResponse({
      workspaceId: begun.value.access.workspace.id,
      items: items.map((item) => {
        if (item.latestPrimaryAssessment) return { ...item, latestPrimaryAssessment: forList(item.latestPrimaryAssessment) };
        return loaded ? { ...item, modelStatus: { status: "unavailable", ...unscoredReasons(item.fact, loaded) } } : item;
      }),
    });
  } catch (error) {
    return recordsErrorResponse(error, "transactions");
  }
}

/**
 * Records one manually entered transaction and scores it on the server with
 * the deployed account-history Transformer. 201 with the stored fact, the
 * model assessment (null when the model could not score it) and `model`
 * saying which; 409 if the source id already exists in this workspace.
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
    return jsonResponse({ fact: result.fact, assessment: result.assessment, model: result.model, notices: result.notices }, 201);
  } catch (error) {
    return recordsErrorResponse(error, "transactions");
  } finally {
    await release();
  }
}

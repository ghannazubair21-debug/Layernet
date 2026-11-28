import { getTransactionFact, listAssessments } from "@/lib/server/db/repository";
import { beginRecordsRequest, isUuid, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/** One transaction and its full assessment history (newest first). Another workspace's id is 404. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginRecordsRequest(request, ["transaction.read", "assessment.read"], { write: false });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Transaction not found." }, 404);
  const { db, access } = begun.value;
  try {
    const fact = await getTransactionFact(db, access.workspace.id, id);
    if (!fact) return jsonResponse({ error: "Transaction not found." }, 404);
    return jsonResponse({ fact, assessments: await listAssessments(db, access.workspace.id, id) });
  } catch (error) {
    return recordsErrorResponse(error, "transactions");
  }
}

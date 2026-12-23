import { forList } from "@/lib/assessmentView";
import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";
import { listReviewQueue } from "@/lib/server/db/repository";

/** Transactions waiting for a person: decided Review or Block, and in no case yet. */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.read", "assessment.read", "case.read"], { write: false });
  if (!begun.ok) return begun.response;
  try {
    const { items, total } = await listReviewQueue(begun.value.db, begun.value.access.workspace.id);
    return jsonResponse({
      items: items.map((item) => (item.latestPrimaryAssessment ? { ...item, latestPrimaryAssessment: forList(item.latestPrimaryAssessment) } : item)),
      total,
    });
  } catch (error) {
    return recordsErrorResponse(error, "review-queue");
  }
}

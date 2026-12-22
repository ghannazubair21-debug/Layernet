import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";
import { listReviewQueue } from "@/lib/server/db/repository";

/** Transactions waiting for a person: decided Review or Block, and in no case yet. */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.read", "assessment.read", "case.read"], { write: false });
  if (!begun.ok) return begun.response;
  try {
    return jsonResponse(await listReviewQueue(begun.value.db, begun.value.access.workspace.id));
  } catch (error) {
    return recordsErrorResponse(error, "review-queue");
  }
}

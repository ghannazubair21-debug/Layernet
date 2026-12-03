import { listAuditEvents } from "@/lib/server/audit";
import { getBatch } from "@/lib/server/ingestion/batches";
import { scheduleBatchProcessing } from "@/lib/server/ingestion/scheduler";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

/** Processing may be resumed from this request (see the scheduler). */
export const maxDuration = 300;

/**
 * One batch with its counts and progress. If the batch is queued or processing
 * but no run holds its lease (for example the previous run hit the time limit),
 * processing is resumed after this response.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Batch not found." }, 404);
  try {
    const batch = await getBatch(begun.db, begun.user.id, id);
    if (!batch) return jsonResponse({ error: "Batch not found." }, 404);
    if (batch.stalled) scheduleBatchProcessing(batch.id);
    const events = await listAuditEvents(begun.db, begun.user.id, { targetId: batch.id, limit: 20 });
    return jsonResponse({ batch, events });
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

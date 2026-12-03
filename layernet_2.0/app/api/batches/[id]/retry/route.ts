import { recordAuditEvent } from "@/lib/server/audit";
import { getBatch, requeueFailedRows } from "@/lib/server/ingestion/batches";
import { scheduleBatchProcessing } from "@/lib/server/ingestion/scheduler";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

export const maxDuration = 300;

/** Re-queues rows that failed during processing. Rejected (invalid) and duplicate rows are not retried. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Batch not found." }, 404);
  try {
    const before = await getBatch(begun.db, begun.user.id, id);
    if (!before) return jsonResponse({ error: "Batch not found." }, 404);
    const requeued = await requeueFailedRows(begun.db, begun.user.id, id);
    if (requeued === 0) return jsonResponse({ error: "This batch has no failed rows to retry.", batch: before }, 409);
    await recordAuditEvent(begun.db, {
      ownerId: begun.user.id,
      actor: { kind: "user", id: begun.user.id },
      action: "batch.retry_requested",
      target: { kind: "batch", id },
      details: { requeued },
    });
    scheduleBatchProcessing(id);
    return jsonResponse({ batch: await getBatch(begun.db, begun.user.id, id), requeued });
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

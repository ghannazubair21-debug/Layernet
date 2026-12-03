import { recordAuditEvent } from "@/lib/server/audit";
import { confirmBatch, getBatch } from "@/lib/server/ingestion/batches";
import { scheduleBatchProcessing } from "@/lib/server/ingestion/scheduler";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

export const maxDuration = 300;

/** Explicit confirmation of a previewed upload: queues its accepted rows and starts processing. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Batch not found." }, 404);
  try {
    const before = await getBatch(begun.db, begun.user.id, id);
    if (!before) return jsonResponse({ error: "Batch not found." }, 404);
    if (!(await confirmBatch(begun.db, begun.user.id, id))) {
      return jsonResponse({ error: "Only a batch that is awaiting confirmation can be confirmed.", batch: before }, 409);
    }
    await recordAuditEvent(begun.db, {
      ownerId: begun.user.id,
      actor: { kind: "user", id: begun.user.id },
      action: "batch.confirmed",
      target: { kind: "batch", id },
      details: { accepted: before.eligibleRows },
    });
    scheduleBatchProcessing(id);
    return jsonResponse({ batch: await getBatch(begun.db, begun.user.id, id) });
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

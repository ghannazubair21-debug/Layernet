import { recordAuditEvent } from "@/lib/server/audit";
import { cancelBatch, getBatch } from "@/lib/server/ingestion/batches";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

/** Discards a previewed upload. Nothing in it is processed; the preview record is kept for the audit trail. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Batch not found." }, 404);
  try {
    const before = await getBatch(begun.db, begun.user.id, id);
    if (!before) return jsonResponse({ error: "Batch not found." }, 404);
    if (!(await cancelBatch(begun.db, begun.user.id, id))) {
      return jsonResponse({ error: "Only a batch that is awaiting confirmation can be discarded.", batch: before }, 409);
    }
    await recordAuditEvent(begun.db, { ownerId: begun.user.id, actor: { kind: "user", id: begun.user.id }, action: "batch.cancelled", target: { kind: "batch", id } });
    return jsonResponse({ batch: await getBatch(begun.db, begun.user.id, id) });
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

import { getBatch } from "@/lib/server/ingestion/batches";
import { scheduleBatchProcessing } from "@/lib/server/ingestion/scheduler";
import { RATE_POLICIES } from "@/lib/server/limits/rateLimit";
import { apiBatch, apiError, apiFailure, apiJson, beginApiRequest } from "@/lib/server/http/externalApi";
import { isUuid } from "@/lib/server/http/responses";

export const maxDuration = 300;

/** Batch status and counts. Batches of other users are reported as not found. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginApiRequest(request, "ingest:read", RATE_POLICIES.apiRead);
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "Batch not found.");
  try {
    const batch = await getBatch(begun.db, begun.principal.ownerId, id);
    if (!batch) return apiError(404, "not_found", "Batch not found.");
    if (batch.stalled) scheduleBatchProcessing(batch.id);
    return apiJson({ batch: apiBatch(batch) });
  } catch (error) {
    return apiFailure(error, "batches");
  }
}

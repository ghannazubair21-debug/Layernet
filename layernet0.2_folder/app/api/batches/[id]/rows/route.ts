import { getBatch, queryBatchRows } from "@/lib/server/ingestion/batches";
import { parseRowFilters } from "@/lib/server/ingestion/rowFilters";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

/** Rows of one batch (preview, results, rejected/failed reasons) with filters. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Batch not found." }, 404);
  const filters = parseRowFilters(new URL(request.url).searchParams);
  if (!filters.ok) return jsonResponse({ error: filters.error }, 400);
  try {
    if (!(await getBatch(begun.db, begun.user.id, id))) return jsonResponse({ error: "Batch not found." }, 404);
    return jsonResponse(await queryBatchRows(begun.db, begun.user.id, { ...filters.query, batchId: id }));
  } catch (error) {
    return errorResponse(error, "batches");
  }
}

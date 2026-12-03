import { getBatch, queryBatchRows } from "@/lib/server/ingestion/batches";
import { parseRowFilters } from "@/lib/server/ingestion/rowFilters";
import { RATE_POLICIES } from "@/lib/server/limits/rateLimit";
import { apiError, apiFailure, apiJson, beginApiRequest } from "@/lib/server/http/externalApi";
import { isUuid } from "@/lib/server/http/responses";

/** Rows of a batch with their outcome, reasons and (for processed rows) the server-calculated score. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginApiRequest(request, "ingest:read", RATE_POLICIES.apiRead);
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return apiError(404, "not_found", "Batch not found.");
  const filters = parseRowFilters(new URL(request.url).searchParams);
  if (!filters.ok) return apiError(400, "invalid_filter", filters.error);
  try {
    if (!(await getBatch(begun.db, begun.principal.ownerId, id))) return apiError(404, "not_found", "Batch not found.");
    const page = await queryBatchRows(begun.db, begun.principal.ownerId, { sort: "row", ...filters.query, batchId: id });
    return apiJson({
      total: page.total,
      items: page.items.map((row) => ({
        row: row.rowNumber,
        sourceTransactionId: row.sourceTransactionId,
        status: row.status,
        issues: row.issues,
        transactionId: row.transactionId,
        score: row.score,
        risk: row.risk,
        decision: row.decision,
      })),
    });
  } catch (error) {
    return apiFailure(error, "batch-rows");
  }
}

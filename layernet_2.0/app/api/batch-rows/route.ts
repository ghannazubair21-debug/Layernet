import { queryBatchRows } from "@/lib/server/ingestion/batches";
import { parseRowFilters } from "@/lib/server/ingestion/rowFilters";
import { beginAuthenticated, errorResponse, jsonResponse } from "@/lib/server/http/responses";

/** Rows across all of the user's batches, highest scores first by default (the suspicious-transaction queue). */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const filters = parseRowFilters(new URL(request.url).searchParams);
  if (!filters.ok) return jsonResponse({ error: filters.error }, 400);
  try {
    return jsonResponse(await queryBatchRows(begun.db, begun.user.id, filters.query));
  } catch (error) {
    return errorResponse(error, "batch-rows");
  }
}

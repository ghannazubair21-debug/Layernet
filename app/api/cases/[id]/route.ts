import { getCase } from "@/lib/server/db/cases";
import { beginRecordsRequest, isUuid, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/** One case with its full, ordered history. Another workspace's case is 404. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginRecordsRequest(request, ["case.read"], { write: false });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Case not found." }, 404);
  try {
    const detail = await getCase(begun.value.db, begun.value.access.workspace.id, id);
    return detail ? jsonResponse(detail) : jsonResponse({ error: "Case not found." }, 404);
  } catch (error) {
    return recordsErrorResponse(error, "cases");
  }
}

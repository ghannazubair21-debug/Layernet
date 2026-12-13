import { listMemberDetails } from "@/lib/server/db/members";
import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/** Admin view of the current workspace's members: role and when it was granted (DR-01). */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["workspace.manage-members"], { write: false });
  if (!begun.ok) return begun.response;
  const { db, access } = begun.value;
  try {
    return jsonResponse({ members: await listMemberDetails(db, access.workspace.id) });
  } catch (error) {
    return recordsErrorResponse(error, "members");
  }
}

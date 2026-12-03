import { WORKSPACE_HEADER } from "@/lib/domain/contracts";
import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/**
 * The caller's own workspaces, for the workspace switcher (G9). Lists only
 * workspaces the caller is a member of, with their role in each. Any
 * workspace header is ignored: the list must still load when the selected
 * workspace has gone, so the client can fall back to the default.
 */
export async function GET(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete(WORKSPACE_HEADER);
  const begun = await beginRecordsRequest(new Request(request.url, { headers }), ["transaction.read"], { write: false });
  if (!begun.ok) return begun.response;
  const { access } = begun.value;
  try {
    return jsonResponse({
      defaultWorkspaceId: access.workspace.id,
      workspaces: access.memberships.map(({ workspace, membership }) => ({
        id: workspace.id,
        name: workspace.name,
        role: membership.role,
      })),
    });
  } catch (error) {
    return recordsErrorResponse(error, "workspaces");
  }
}

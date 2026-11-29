import { PERMISSIONS, roleCan } from "@/lib/domain/contracts";
import { listWorkspaceMembers } from "@/lib/server/db/repository";
import { beginRecordsRequest, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/**
 * The caller's current workspace: who they are in it, what their role allows,
 * and the members by name (for case assignment and history). The permission
 * list only lets the UI hide actions it cannot take; every write is still
 * authorized on the server.
 */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["transaction.read"], { write: false });
  if (!begun.ok) return begun.response;
  const { db, access } = begun.value;
  try {
    return jsonResponse({
      workspace: { id: access.workspace.id, name: access.workspace.name },
      me: {
        userId: access.user.id,
        displayName: access.user.displayName,
        role: access.role,
        permissions: PERMISSIONS.filter((permission) => roleCan(access.role, permission)),
      },
      members: await listWorkspaceMembers(db, access.workspace.id),
    });
  } catch (error) {
    return recordsErrorResponse(error, "workspace");
  }
}

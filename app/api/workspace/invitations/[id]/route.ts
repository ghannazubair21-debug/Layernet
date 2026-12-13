import { revokeInvitation } from "@/lib/server/db/members";
import { beginRecordsRequest, isUuid, jsonResponse, recordsErrorResponse } from "@/lib/server/api/records";

/** Revokes an open invitation (admin only). Another workspace's invitation is 404. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginRecordsRequest(request, ["workspace.manage-members"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const { id } = await params;
    if (!isUuid(id)) return jsonResponse({ error: "Invitation not found." }, 404);
    const invitation = await revokeInvitation(db, { workspaceId: access.workspace.id, invitationId: id, revokedBy: access.user.id });
    return jsonResponse({ invitation });
  } catch (error) {
    return recordsErrorResponse(error, "invitations");
  } finally {
    await release();
  }
}

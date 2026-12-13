import { ChangeMemberRoleRequestSchema, changeMemberRole, removeMember } from "@/lib/server/db/members";
import { beginRecordsRequest, isUuid, jsonResponse, readRecordBody, recordsErrorResponse } from "@/lib/server/api/records";

type Context = { params: Promise<{ userId: string }> };
const NOT_FOUND = "Member not found.";

/**
 * Changes a member's role (admin only). The admin check is repeated on the
 * locked membership rows, and a change that would leave no admin is refused (409).
 */
export async function PATCH(request: Request, { params }: Context) {
  const begun = await beginRecordsRequest(request, ["workspace.manage-members"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const { userId } = await params;
    if (!isUuid(userId)) return jsonResponse({ error: NOT_FOUND }, 404);
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const { role } = ChangeMemberRoleRequestSchema.parse(body.value);
    const result = await changeMemberRole(db, { workspaceId: access.workspace.id, userId, role, actorUserId: access.user.id });
    return jsonResponse({ userId, ...result });
  } catch (error) {
    return recordsErrorResponse(error, "members");
  } finally {
    await release();
  }
}

/**
 * Removes a member (admin), or lets the caller leave (their own user id, any
 * role). The last admin can neither be removed nor leave (409).
 */
export async function DELETE(request: Request, { params }: Context) {
  const begun = await beginRecordsRequest(request, ["transaction.read"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const { userId } = await params;
    if (!isUuid(userId)) return jsonResponse({ error: NOT_FOUND }, 404);
    const result = await removeMember(db, { workspaceId: access.workspace.id, userId, actorUserId: access.user.id });
    return jsonResponse({ userId, ...result });
  } catch (error) {
    return recordsErrorResponse(error, "members");
  } finally {
    await release();
  }
}

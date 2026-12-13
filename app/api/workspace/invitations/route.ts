import { CreateInvitationRequestSchema, createInvitation, listInvitations, pruneEndedInvitations } from "@/lib/server/db/members";
import { beginRecordsRequest, jsonResponse, readRecordBody, recordsErrorResponse } from "@/lib/server/api/records";

/** The current workspace's invitations (admin only). Never includes a token or its hash. */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["workspace.manage-members"], { write: false });
  if (!begun.ok) return begun.response;
  const { db, access } = begun.value;
  try {
    return jsonResponse({ invitations: await listInvitations(db, access.workspace.id) });
  } catch (error) {
    return recordsErrorResponse(error, "invitations");
  }
}

/**
 * Creates an invitation (admin only). The response carries the link once, as a
 * fragment (`/invite#<token>`) so the token never reaches a server log or a
 * Referer header; it is not stored and cannot be shown again.
 */
export async function POST(request: Request) {
  const begun = await beginRecordsRequest(request, ["workspace.manage-members"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const input = CreateInvitationRequestSchema.parse(body.value);
    await pruneQuietly(db);
    const { invitation, token } = await createInvitation(db, {
      workspaceId: access.workspace.id,
      role: input.role,
      createdBy: access.user.id,
      expiresInDays: input.expiresInDays,
    });
    return jsonResponse({ invitation, invitePath: `/invite#${token}` }, 201);
  } catch (error) {
    return recordsErrorResponse(error, "invitations");
  } finally {
    await release();
  }
}

/** Retention (D5): rows that ended over 30 days ago are deleted; their audit events stay. */
async function pruneQuietly(db: Parameters<typeof pruneEndedInvitations>[0]) {
  try {
    await pruneEndedInvitations(db);
  } catch (error) {
    console.error(`[layernet:invitations] prune failed (${error instanceof Error ? error.name : "unknown"}).`);
  }
}

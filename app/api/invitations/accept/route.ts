import { WORKSPACE_HEADER } from "@/lib/domain/contracts";
import { AcceptInvitationRequestSchema, INVALID_INVITATION_MESSAGE, acceptInvitation } from "@/lib/server/db/members";
import { beginRecordsRequest, jsonResponse, readRecordBody, recordsErrorResponse } from "@/lib/server/api/records";

/**
 * Accepts an invitation for the signed-in user. Needs sign-in only, not a role:
 * any workspace header is ignored. The token comes in the body and is never
 * echoed, logged or audited; every unusable token gets the same 404.
 */
export async function POST(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete(WORKSPACE_HEADER);
  // A body-less copy for authorization only; the body is read (size-limited) from the original.
  const begun = await beginRecordsRequest(new Request(request.url, { method: "POST", headers }), ["transaction.read"], {
    write: true,
  });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const parsed = AcceptInvitationRequestSchema.safeParse(body.value);
    // A malformed body is reported like any unusable link, without naming the token field's value.
    if (!parsed.success) return jsonResponse({ error: INVALID_INVITATION_MESSAGE }, 404);
    const accepted = await acceptInvitation(db, { token: parsed.data.token, userId: access.user.id });
    return jsonResponse(accepted);
  } catch (error) {
    return recordsErrorResponse(error, "invitations");
  } finally {
    await release();
  }
}

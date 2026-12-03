import { recordAuditEvent } from "@/lib/server/audit";
import { revokeApiKey } from "@/lib/server/auth/apiKeys";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";

/** Revokes one of the user's keys immediately. Revocation cannot be undone. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "API key not found." }, 404);
  try {
    const revoked = await revokeApiKey(begun.db, begun.user.id, id);
    if (!revoked) return jsonResponse({ error: "API key not found." }, 404);
    await recordAuditEvent(begun.db, { ownerId: begun.user.id, actor: { kind: "user", id: begun.user.id }, action: "api_key.revoked", target: { kind: "api-key", id } });
    return jsonResponse({ apiKey: revoked });
  } catch (error) {
    return errorResponse(error, "api-keys");
  }
}

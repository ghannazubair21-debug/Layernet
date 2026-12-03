import { recordAuditEvent } from "@/lib/server/audit";
import { CreateApiKeySchema, TooManyKeysError, createApiKey, listApiKeys } from "@/lib/server/auth/apiKeys";
import { consumeRateLimit, RATE_POLICIES } from "@/lib/server/limits/rateLimit";
import { beginAuthenticated, errorResponse, jsonResponse, readJson } from "@/lib/server/http/responses";

/** The signed-in user's API keys (never their secrets). */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  try {
    return jsonResponse({ items: await listApiKeys(begun.db, begun.user.id) });
  } catch (error) {
    return errorResponse(error, "api-keys");
  }
}

/** Creates a key. The full key is in this response only; it cannot be shown again. */
export async function POST(request: Request) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  try {
    const body = await readJson(request);
    if (!body.ok) return body.response;
    const input = CreateApiKeySchema.parse(body.value);
    const limit = await consumeRateLimit(begun.db, RATE_POLICIES.keyCreate, begun.user.id);
    if (!limit.allowed) return jsonResponse({ error: "Too many keys created recently. Try again later." }, 429, { "Retry-After": String(limit.retryAfterSeconds) });
    const created = await createApiKey(begun.db, begun.user.id, input);
    await recordAuditEvent(begun.db, {
      ownerId: begun.user.id,
      actor: { kind: "user", id: begun.user.id },
      action: "api_key.created",
      target: { kind: "api-key", id: created.view.id },
      details: { name: created.view.name, scopes: created.view.scopes.join(" "), expiresAt: created.view.expiresAt },
    });
    return jsonResponse({ key: created.key, apiKey: created.view }, 201);
  } catch (error) {
    if (error instanceof TooManyKeysError) return jsonResponse({ error: error.message }, 409);
    return errorResponse(error, "api-keys");
  }
}

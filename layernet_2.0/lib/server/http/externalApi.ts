import { ZodError } from "zod";
import { recordAuditEvent } from "@/lib/server/audit";
import { authenticateApiKey, type ApiKeyScope, type ApiPrincipal } from "@/lib/server/auth/apiKeys";
import { DatabaseUnavailableError, type Database } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db";
import type { BatchSummary } from "@/lib/server/ingestion/batches";
import { consumeRateLimit, type RatePolicy } from "@/lib/server/limits/rateLimit";

/**
 * Request handling for the external ingestion API (/api/v1/*). Authentication
 * is by API key only (Authorization: Bearer); session cookies are ignored, so
 * a browser session cannot be used against this API (and vice versa).
 *
 * Error format: { "error": { "code": "snake_case", "message": "…", "details"?: [...] } }
 */
export function apiJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function apiError(status: number, code: string, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): Response {
  return apiJson({ error: { code, message, ...extra } }, status, headers);
}

export type ApiBegun = { ok: true; db: Database; principal: ApiPrincipal } | { ok: false; response: Response };

export async function beginApiRequest(request: Request, scope: ApiKeyScope, policy: RatePolicy): Promise<ApiBegun> {
  try {
    const db = await getDatabase();
    const auth = await authenticateApiKey(db, request.headers.get("authorization"));
    if (!auth.ok) {
      if (auth.rejectedKey) {
        await recordAuditEvent(db, {
          ownerId: auth.rejectedKey.ownerId,
          actor: { kind: "api-key", id: auth.rejectedKey.keyId },
          action: "api_key.rejected",
          target: { kind: "api-key", id: auth.rejectedKey.keyId },
          details: { reason: auth.rejectedKey.reason },
        });
      }
      return { ok: false, response: apiError(401, "invalid_api_key", auth.error, {}, { "WWW-Authenticate": 'Bearer realm="layernet"' }) };
    }
    if (!auth.principal.scopes.includes(scope)) {
      return { ok: false, response: apiError(403, "insufficient_scope", `This API key does not have the "${scope}" permission.`) };
    }
    const limit = await consumeRateLimit(db, policy, auth.principal.keyId);
    if (!limit.allowed) {
      return {
        ok: false,
        response: apiError(429, "rate_limited", `Too many requests for this API key. Retry after ${limit.retryAfterSeconds} seconds.`, {}, { "Retry-After": String(limit.retryAfterSeconds) }),
      };
    }
    return { ok: true, db, principal: auth.principal };
  } catch (error) {
    return { ok: false, response: apiFailure(error, "auth") };
  }
}

/** Safe mapping of unexpected failures; never includes internal messages or submitted values. */
export function apiFailure(error: unknown, scope: string): Response {
  if (error instanceof ZodError) {
    return apiError(422, "invalid_request", "The request is not valid.", {
      details: error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  if (error instanceof DatabaseUnavailableError) return apiError(503, "database_unavailable", "The database is unavailable. Retry later.");
  console.error(`[layernet:api:${scope}] request failed (${error instanceof Error ? error.name : "unknown"}).`);
  return apiError(500, "server_error", "The request could not be completed because of a server or database error. Retry later.");
}

/** The external representation of a batch. */
export function apiBatch(batch: BatchSummary) {
  return {
    id: batch.id,
    status: batch.status,
    createdAt: batch.createdAt,
    confirmedAt: batch.confirmedAt,
    startedAt: batch.startedAt,
    completedAt: batch.completedAt,
    totalRows: batch.totalRows,
    rows: batch.counts,
    progress: { done: batch.doneRows, total: batch.eligibleRows },
    risk: batch.risk,
    failureReason: batch.failureReason,
    notices: batch.notices,
    links: { self: `/api/v1/batches/${batch.id}`, rows: `/api/v1/batches/${batch.id}/rows` },
  };
}

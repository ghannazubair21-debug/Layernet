import "server-only";
import { ZodError } from "zod";
import type { Permission } from "@/lib/domain/contracts";
import { requirePermission, AccessError, type AccessContext } from "@/lib/server/auth/access";
import { authorizeRequest } from "@/lib/server/auth/requestAccess";
import { CaseError } from "@/lib/server/db/cases";
import { DatabaseUnavailableError, type Database } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db/neon";
import { MemberError } from "@/lib/server/db/members";
import { UnstorableAmountError } from "@/lib/server/db/repository";
import { RECORDS_WRITE_POLICY, enforceLimits } from "@/lib/server/limits/policies";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { checkRequestOrigin } from "@/lib/server/requestGuard";

/**
 * Shared request handling for the persisted-records APIs (transactions,
 * assessments, cases). Every route: authenticates, resolves the workspace,
 * checks the permission on the server, and (for writes) checks the origin and
 * the shared write limits. Errors never expose internals.
 */

export const MAX_RECORD_BODY_BYTES = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export interface RecordsRequest {
  db: Database;
  access: AccessContext;
  /** Must be called when a write finishes (limits leases also expire on their own). */
  release: () => Promise<void>;
}

export type BeginResult = { ok: true; value: RecordsRequest } | { ok: false; response: Response };

const noop = async () => undefined;

/** Authenticates and authorizes one request; `permissions` must all be held. */
export async function beginRecordsRequest(
  request: Request,
  permissions: readonly [Permission, ...Permission[]],
  options: { write: boolean },
): Promise<BeginResult> {
  if (options.write) {
    const guard = checkRequestOrigin(request);
    if (!guard.ok) return { ok: false, response: jsonResponse({ error: guard.error }, guard.status) };
  }
  const authorized = await authorizeRequest(request, permissions[0]);
  if (!authorized.ok) return authorized;
  const access = authorized.principal.access;
  if (access === null) {
    // Dev-only E2E bypass has no real workspace to read or write.
    return { ok: false, response: jsonResponse({ error: "Saved records need a signed-in session." }, 503) };
  }
  try {
    for (const permission of permissions.slice(1)) requirePermission(access, permission);
  } catch (error) {
    if (error instanceof AccessError) return { ok: false, response: jsonResponse({ error: error.message }, error.status) };
    throw error;
  }

  const db = getDatabase();
  if (!options.write) return { ok: true, value: { db, access, release: noop } };
  const limits = await enforceLimits(db, RECORDS_WRITE_POLICY, authorized.principal);
  if (!limits.ok) return { ok: false, response: limits.response };
  return { ok: true, value: { db, access, release: limits.release } };
}

export async function readRecordBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const body = await readBoundedJson(request, MAX_RECORD_BODY_BYTES);
  return body.ok ? body : { ok: false, response: jsonResponse({ error: body.error }, body.status) };
}

/** Maps a failure to a safe response. Validation details name fields, never values. */
export function recordsErrorResponse(error: unknown, scope: string): Response {
  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: "The request is not valid.",
        issues: error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      422,
    );
  }
  if (error instanceof UnstorableAmountError) return jsonResponse({ error: error.message }, 422);
  if (error instanceof CaseError) return jsonResponse({ error: error.message }, error.status);
  if (error instanceof MemberError) return jsonResponse({ error: error.message }, error.status);
  if (error instanceof DatabaseUnavailableError) return jsonResponse({ error: "Saved records are unavailable. Retry shortly." }, 503);
  console.error(`[layernet:${scope}] request failed (${error instanceof Error ? error.name : "unknown"}).`);
  return jsonResponse({ error: "The request could not be completed. Retry shortly." }, 503);
}

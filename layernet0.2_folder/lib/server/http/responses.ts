import { ZodError } from "zod";
import { DatabaseUnavailableError, type Database } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db";
import { UnstorableAmountError } from "@/lib/server/db/repository";
import { SESSION_COOKIE, findSessionUser, readCookie, type SessionUser } from "@/lib/server/auth/session";
import { readBoundedJson } from "./readJsonBody";
import { checkRequestOrigin } from "./requestGuard";

/** Request handling shared by every API route. Errors never expose internals, values or stack traces. */
export const MAX_BODY_BYTES = 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export type Begun = { ok: true; db: Database; user: SessionUser } | { ok: false; response: Response };

/**
 * Authenticates one API request from its session cookie. Writes also pass the
 * origin guard (cross-site and DNS-rebinding protection) before anything else.
 */
export async function beginAuthenticated(request: Request, options: { write: boolean }): Promise<Begun> {
  if (options.write) {
    const guard = checkRequestOrigin(request);
    if (!guard.ok) return { ok: false, response: jsonResponse({ error: guard.error }, guard.status) };
  }
  const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
  if (!token) return { ok: false, response: jsonResponse({ error: "Sign in required." }, 401) };
  try {
    const db = await getDatabase();
    const user = await findSessionUser(db, token);
    if (!user) return { ok: false, response: jsonResponse({ error: "Your session has ended. Sign in again." }, 401) };
    return { ok: true, db, user };
  } catch (error) {
    return { ok: false, response: errorResponse(error, "auth") };
  }
}

export async function readJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const body = await readBoundedJson(request, MAX_BODY_BYTES);
  return body.ok ? body : { ok: false, response: jsonResponse({ error: body.error }, body.status) };
}

/** Maps a failure to a safe response. Validation details name fields and rules, never submitted values. */
export function errorResponse(error: unknown, scope: string): Response {
  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: "Some fields are not valid. Correct them and try again.",
        issues: error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      422,
    );
  }
  if (error instanceof UnstorableAmountError) {
    return jsonResponse({ error: error.message, issues: [{ path: "amount", message: error.message }] }, 422);
  }
  if (error instanceof DatabaseUnavailableError) {
    return jsonResponse({ error: "The database is unavailable. Check the server's database configuration and retry." }, 503);
  }
  console.error(`[layernet:${scope}] request failed (${error instanceof Error ? error.name : "unknown"}).`);
  return jsonResponse({ error: "The request could not be completed because of a server or database error. Retry shortly." }, 500);
}

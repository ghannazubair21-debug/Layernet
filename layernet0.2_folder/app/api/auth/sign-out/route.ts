import { getDatabase } from "@/lib/server/db";
import { SESSION_COOKIE, clearSessionCookieHeader, deleteSession, isSecureRequest, readCookie } from "@/lib/server/auth/session";
import { errorResponse, jsonResponse } from "@/lib/server/http/responses";
import { checkRequestOrigin } from "@/lib/server/http/requestGuard";

/** Ends the session on the server (the token stops working) and clears the cookie. */
export async function POST(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return jsonResponse({ error: guard.error }, guard.status);
  try {
    await deleteSession(await getDatabase(), readCookie(request.headers.get("cookie"), SESSION_COOKIE));
    return jsonResponse({ signedOut: true }, 200, { "Set-Cookie": clearSessionCookieHeader(isSecureRequest(request)) });
  } catch (error) {
    return errorResponse(error, "sign-out");
  }
}

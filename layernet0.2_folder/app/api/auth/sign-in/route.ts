import { getDatabase } from "@/lib/server/db";
import { timingDummyHash, verifyPassword } from "@/lib/server/auth/password";
import { createSession, isSecureRequest, sessionCookieHeader } from "@/lib/server/auth/session";
import { clearFailures, isLocked, recordFailure } from "@/lib/server/auth/throttle";
import { errorResponse, jsonResponse, readJson } from "@/lib/server/http/responses";
import { checkRequestOrigin } from "@/lib/server/http/requestGuard";
import { SignInSchema } from "@/lib/validation/auth";

const INVALID = "The email or password is incorrect.";

/** Verifies credentials and starts a session. The same message is used for unknown emails and wrong passwords. */
export async function POST(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return jsonResponse({ error: guard.error }, guard.status);
  try {
    const body = await readJson(request);
    if (!body.ok) return body.response;
    const input = SignInSchema.parse(body.value);
    const db = await getDatabase();
    if (await isLocked(db, input.email)) {
      return jsonResponse({ error: "Too many failed sign-in attempts. Wait 15 minutes and try again." }, 429);
    }
    const { rows } = await db.query("SELECT id, email, display_name, password_hash FROM users WHERE email = $1", [input.email]);
    const user = rows[0];
    const valid = await verifyPassword(input.password, user ? String(user.password_hash) : await timingDummyHash());
    if (!user || !valid) {
      await recordFailure(db, input.email);
      return jsonResponse({ error: INVALID }, 401);
    }
    await clearFailures(db, input.email);
    const session = await createSession(db, String(user.id));
    return jsonResponse(
      { user: { id: String(user.id), email: String(user.email), displayName: String(user.display_name) } },
      200,
      { "Set-Cookie": sessionCookieHeader(session.token, isSecureRequest(request)) },
    );
  } catch (error) {
    return errorResponse(error, "sign-in");
  }
}

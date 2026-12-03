import { randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/auth/password";
import { createSession, isSecureRequest, sessionCookieHeader } from "@/lib/server/auth/session";
import { errorResponse, jsonResponse, readJson } from "@/lib/server/http/responses";
import { checkRequestOrigin } from "@/lib/server/http/requestGuard";
import { SignUpSchema } from "@/lib/validation/auth";

/** Creates an account and signs it in. 201 on success; 409 if the email is already registered. */
export async function POST(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return jsonResponse({ error: guard.error }, guard.status);
  try {
    const body = await readJson(request);
    if (!body.ok) return body.response;
    const input = SignUpSchema.parse(body.value);
    const db = await getDatabase();
    const passwordHash = await hashPassword(input.password);
    const userId = randomUUID();
    const { rows } = await db.query(
      `INSERT INTO users (id, email, display_name, password_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [userId, input.email, input.displayName, passwordHash],
    );
    if (rows.length === 0) {
      return jsonResponse(
        { error: "An account with this email already exists. Sign in instead.", issues: [{ path: "email", message: "This email is already registered." }] },
        409,
      );
    }
    const session = await createSession(db, userId);
    return jsonResponse(
      { user: { id: userId, email: input.email, displayName: input.displayName } },
      201,
      { "Set-Cookie": sessionCookieHeader(session.token, isSecureRequest(request)) },
    );
  } catch (error) {
    return errorResponse(error, "sign-up");
  }
}

import "server-only";
import { cookies } from "next/headers";
import { DatabaseUnavailableError } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db";
import { SESSION_COOKIE, findSessionUser, type SessionUser } from "./session";

export type CurrentUserResult = { status: "signed-in"; user: SessionUser } | { status: "signed-out" } | { status: "unavailable" };

/** For Server Components: resolves the signed-in user from the session cookie. */
export async function getCurrentUser(): Promise<CurrentUserResult> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return { status: "signed-out" };
  try {
    const user = await findSessionUser(await getDatabase(), token);
    return user ? { status: "signed-in", user } : { status: "signed-out" };
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) return { status: "unavailable" };
    console.error(`[layernet:auth] session lookup failed (${error instanceof Error ? error.name : "unknown"}).`);
    return { status: "unavailable" };
  }
}

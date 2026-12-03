import { beginAuthenticated, jsonResponse } from "@/lib/server/http/responses";

/** The signed-in user, or 401. */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  return jsonResponse({ user: begun.user });
}

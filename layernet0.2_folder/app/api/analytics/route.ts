import { summarizeTransactions } from "@/lib/server/db/repository";
import { beginAuthenticated, errorResponse, jsonResponse } from "@/lib/server/http/responses";

/** Aggregates over all of the signed-in user's saved records (computed in SQL). No fraud labels exist here. */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  try {
    return jsonResponse(await summarizeTransactions(begun.db, begun.user.id));
  } catch (error) {
    return errorResponse(error, "analytics");
  }
}

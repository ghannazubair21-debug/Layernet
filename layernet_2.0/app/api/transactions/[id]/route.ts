import { getLatestAssessment, getTransactionFact } from "@/lib/server/db/repository";
import { beginAuthenticated, errorResponse, isUuid, jsonResponse } from "@/lib/server/http/responses";
import { explainTransaction } from "@/lib/server/transactions/explain";

/** One saved transaction with its assessment and behavioural context. Another user's id is reported as not found. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonResponse({ error: "Transaction not found." }, 404);
  try {
    const fact = await getTransactionFact(begun.db, begun.user.id, id);
    const assessment = fact ? await getLatestAssessment(begun.db, begun.user.id, fact.id) : null;
    if (!fact || !assessment) return jsonResponse({ error: "Transaction not found." }, 404);
    return jsonResponse(await explainTransaction(begun.db, fact, assessment));
  } catch (error) {
    return errorResponse(error, "transactions");
  }
}

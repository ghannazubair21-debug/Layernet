import { countTransactions, listTransactions, toSavedTransaction } from "@/lib/server/db/repository";
import { beginAuthenticated, errorResponse, jsonResponse, readJson } from "@/lib/server/http/responses";
import { explainTransaction } from "@/lib/server/transactions/explain";
import { ingestManualTransaction } from "@/lib/server/transactions/ingest";

/** The signed-in user's saved transactions, newest first, each with its rules assessment. */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const limitParam = new URL(request.url).searchParams.get("limit");
  const limit = limitParam === null ? 50 : Number(limitParam);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return jsonResponse({ error: "limit must be an integer from 1 to 500." }, 400);
  try {
    const [items, total] = await Promise.all([listTransactions(begun.db, begun.user.id, limit), countTransactions(begun.db, begun.user.id)]);
    return jsonResponse({ items, total });
  } catch (error) {
    return errorResponse(error, "transactions");
  }
}

/**
 * Validates, scores (rules baseline v1.1, on the server) and saves one
 * transaction. 201 with the saved record and its explanation; 409 if the
 * transaction id already exists for this user (nothing is overwritten);
 * 422 with field-level issues for invalid input.
 */
export async function POST(request: Request) {
  const begun = await beginAuthenticated(request, { write: true });
  if (!begun.ok) return begun.response;
  try {
    const body = await readJson(request);
    if (!body.ok) return body.response;
    const result = await ingestManualTransaction(begun.db, begun.user.id, body.value);
    if (result.status === "duplicate") {
      return jsonResponse(
        {
          error: "A transaction with this ID is already saved. Saved records are never overwritten.",
          existingId: result.existingId,
          issues: [{ path: "sourceTransactionId", message: "This transaction ID is already saved. Use a new ID." }],
        },
        409,
      );
    }
    // The record is already committed: an explanation failure must not turn that into an error.
    try {
      const detail = await explainTransaction(begun.db, result.fact, result.assessment);
      return jsonResponse({ ...detail, notices: result.notices }, 201);
    } catch {
      console.error("[layernet:transactions] explanation unavailable after a successful write.");
      return jsonResponse(
        {
          transaction: toSavedTransaction(result.fact, result.assessment),
          notices: [...result.notices, "The transaction was saved, but its explanation could not be loaded. Open it from History."],
        },
        201,
      );
    }
  } catch (error) {
    return errorResponse(error, "transactions");
  }
}

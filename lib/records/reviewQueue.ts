import type { Transaction } from "@/lib/types";
import type { RecordsMode } from "./RecordsMode";
import { requestRecordsJson, toUiTransaction, type ServerTransactionItem } from "./serverRecords";
import { transactionStoreFor } from "./transactionStore";

export interface ReviewQueueView {
  items: Transaction[];
  /** Everything waiting; more than `items` when the server's list limit is reached. */
  total: number;
}

export async function fetchReviewQueue(mode: RecordsMode): Promise<ReviewQueueView> {
  if (mode === "server") {
    const queue = await requestRecordsJson<{ items: ServerTransactionItem[]; total: number }>("/api/review-queue");
    return { items: queue.items.map(toUiTransaction), total: queue.total };
  }
  // Browser-only mode has no cases, so everything the model flagged is waiting. Same order as the server.
  const rank = (item: Transaction) => (item.status === "Flagged" ? 2 : 0) + (item.assessment?.assessorKind === "model" ? 1 : 0);
  const items = (await transactionStoreFor("local").list())
    .filter((item) => item.status === "Flagged" || item.status === "Reviewed")
    .sort((a, b) => rank(b) - rank(a) || (b.assessment?.score ?? 0) - (a.assessment?.score ?? 0));
  return { items, total: items.length };
}

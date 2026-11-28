/**
 * Builds the explanation shown after a transaction is recorded: the rules
 * baseline result plus behavioural features computed from the workspace's own
 * earlier transactions of the same account.
 *
 * Runs on the server because accounts are matched by their pseudonymized
 * reference (D4): the browser never learns the key, so it cannot match a raw
 * account id against stored history, and no endpoint ever hands out a
 * pseudonym for an arbitrary value.
 */
import type { TransactionFact } from "@/lib/domain/contracts";
import { createBehavioralBaseline } from "@/lib/behavioralBaseline";
import { engineerTransactionFeatures } from "@/lib/featureEngineering";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { AnalysisResult, TransactionRecord } from "@/lib/types";
import type { Database } from "@/lib/server/db/database";
import { listPriorFactsForAccount } from "@/lib/server/db/repository";

/** The fact as the shared analysis code reads it; account and device are compared by pseudonym. */
export function factAsRecord(fact: TransactionFact): TransactionRecord {
  return {
    transactionId: fact.sourceTransactionId,
    timestamp: fact.eventTime,
    amount: fact.amount,
    type: fact.type,
    ...(fact.currency ? { currency: fact.currency } : {}),
    ...(fact.accountRef ? { accountId: fact.accountRef } : {}),
    ...(fact.location ? { location: fact.location } : {}),
    ...(fact.channel ? { channel: fact.channel } : {}),
    ...(fact.deviceRef ? { deviceId: fact.deviceRef } : {}),
  };
}

/**
 * The stored score is computed in ingest from the same inputs; this repeats
 * the (deterministic) rules call only to return its explanation text.
 */
export async function explainRecordedTransaction(db: Database, fact: TransactionFact): Promise<AnalysisResult> {
  const record = factAsRecord(fact);
  const history = fact.accountRef
    ? (await listPriorFactsForAccount(db, fact.workspaceId, fact.accountRef, fact.eventTime)).map(factAsRecord)
    : [];
  const baseline = createBehavioralBaseline(record, history);
  const features = engineerTransactionFeatures(record, history, baseline);
  return { ...analyzeTransaction(record), features, behavioralBaseline: baseline };
}

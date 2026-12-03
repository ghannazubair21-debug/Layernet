/**
 * Builds the analyst-facing explanation of one saved transaction: the stored
 * rules assessment plus behavioural context computed from the same user's
 * earlier transactions for the same (pseudonymised) account. Adapted from the
 * main project's lib/server/transactions/analysis.ts.
 *
 * Behavioural context is DISPLAY CONTEXT ONLY. It does not change the score.
 * It is point-in-time: only earlier events that were already recorded when the
 * transaction was assessed (see listPriorFactsForAccount).
 */
import { createBehavioralBaseline } from "@/lib/behavioralBaseline";
import { engineerTransactionFeatures } from "@/lib/featureEngineering";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { BehavioralBaseline, TransactionFeatures, TransactionRecord } from "@/lib/types";
import type { Database } from "@/lib/server/db/database";
import {
  listPriorFactsForAccount,
  toSavedTransaction,
  type RiskAssessment,
  type SavedTransaction,
  type TransactionFact,
} from "@/lib/server/db/repository";

export type TransactionDetail = {
  transaction: SavedTransaction;
  assessment: Omit<RiskAssessment, "transactionId">;
  explanation: { method: string; scoreMeaning: string; recommendation: string; summary: string };
  behaviour: {
    accountSupplied: boolean;
    historicalTransactionCount: number;
    firstObservedAt: string | null;
    lastObservedAt: string | null;
    averageAmount: number | null;
    amountStandardDeviation: number | null;
    amountZScore: number | null;
    minutesSincePreviousTransaction: number | null;
    transactionsLastHour: number | null;
    transactionsLast24Hours: number | null;
    amountLast24Hours: number | null;
    mostCommonLocation: string | null;
    mostCommonChannel: string | null;
    locationChanged: boolean | null;
    channelChanged: boolean | null;
    deviceChanged: boolean | null;
    usedInScore: false;
  };
};

const RECOMMENDATION = {
  Block: "Block and escalate to investigation",
  Review: "Mark for manual review",
  Clear: "Clear the transaction",
} as const;

export function factAsRecord(fact: TransactionFact): TransactionRecord {
  return {
    transactionId: fact.sourceTransactionId,
    timestamp: fact.eventTime,
    amount: fact.amount,
    currency: fact.currency,
    type: fact.type,
    ...(fact.accountRef ? { accountId: fact.accountRef } : {}),
    ...(fact.location ? { location: fact.location } : {}),
    ...(fact.channel ? { channel: fact.channel } : {}),
    ...(fact.deviceRef ? { deviceId: fact.deviceRef } : {}),
  };
}

function behaviourView(fact: TransactionFact, baseline: BehavioralBaseline, features: TransactionFeatures): TransactionDetail["behaviour"] {
  return {
    accountSupplied: fact.accountRef !== null,
    historicalTransactionCount: baseline.historicalTransactionCount,
    firstObservedAt: baseline.firstObservedAt,
    lastObservedAt: baseline.lastObservedAt,
    averageAmount: baseline.averageAmount,
    amountStandardDeviation: baseline.amountStandardDeviation,
    amountZScore: features.userBehavior.amountZScore,
    minutesSincePreviousTransaction: features.minutesSincePreviousTransaction,
    transactionsLastHour: features.transactionsLastHour,
    transactionsLast24Hours: features.transactionsLast24Hours,
    amountLast24Hours: features.amountLast24Hours,
    mostCommonLocation: baseline.mostCommonLocation,
    mostCommonChannel: baseline.mostCommonChannel,
    locationChanged: features.locationChanged,
    channelChanged: features.channelChanged,
    deviceChanged: features.deviceChanged,
    usedInScore: false,
  };
}

export async function explainTransaction(db: Database, fact: TransactionFact, assessment: RiskAssessment): Promise<TransactionDetail> {
  const record = factAsRecord(fact);
  const history = fact.accountRef
    ? (await listPriorFactsForAccount(db, fact.ownerId, fact.accountRef, fact.eventTime, assessment.recordedAt)).map(factAsRecord)
    : [];
  const baseline = createBehavioralBaseline(record, history);
  const features = engineerTransactionFeatures(record, history, baseline);
  // The rules call is deterministic; it is repeated only to obtain the explanation text for the stored decision.
  const rules = analyzeTransaction(record);
  const { transactionId: _omit, ...storedAssessment } = assessment;
  void _omit;
  return {
    transaction: toSavedTransaction(fact, assessment),
    assessment: storedAssessment,
    explanation: {
      method: rules.method,
      scoreMeaning: rules.scoreMeaning,
      // Follows the stored decision (the same wording as the rules baseline's recommendation).
      recommendation: RECOMMENDATION[assessment.decision],
      summary: rules.explanation,
    },
    behaviour: behaviourView(fact, baseline, features),
  };
}

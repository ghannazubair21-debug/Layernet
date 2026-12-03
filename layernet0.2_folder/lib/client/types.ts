import type { RiskLevel, TransactionDecision } from "@/lib/types";

/** JSON shapes returned by this app's API (mirrors lib/server/db/repository.ts and lib/server/transactions/explain.ts). */
export type SavedTransaction = {
  id: string;
  transactionId: string;
  eventTime: string;
  amount: number;
  currency: string;
  type: string;
  channel: string | null;
  location: string | null;
  hasAccountRef: boolean;
  hasDeviceRef: boolean;
  ingestedAt: string;
  score: number;
  risk: RiskLevel;
  decision: TransactionDecision;
};

export type TransactionList = { items: SavedTransaction[]; total: number };

export type TransactionDetail = {
  transaction: SavedTransaction;
  assessment: {
    id: string;
    assessor: { kind: "rules"; name: string; version: string };
    featureSchemaVersion: string;
    inputSha256: string;
    score: number;
    scoreMin: number;
    scoreMax: number;
    scoreSemantics: "uncalibrated-heuristic";
    decision: TransactionDecision;
    factors: string[];
    limitations: string[];
    assessedAt: string;
    recordedAt: string;
  };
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
  notices?: string[];
};

export type AnalyticsSummary = {
  total: number;
  averageScore: number | null;
  byDecision: Record<TransactionDecision, number>;
  byType: { label: string; value: number }[];
  byChannel: { label: string; value: number }[];
  byCurrency: { label: string; value: number }[];
  scoreBands: { label: string; value: number }[];
  trend: { t: number; score: number; id: string }[];
  trendLimited: boolean;
};

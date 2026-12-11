import type { RiskLevel, Transaction } from "./types";

export type TransactionMetrics = {
  total: number;
  scored: number;
  unscored: number;
  /** Assessed by the account-history Transformer. */
  modelScored: number;
  /** Historical rules scores (imported or saved before model scoring); shown as recorded. */
  historicalRulesScored: number;
  nonClearDecisions: number;
  nonClearSharePercent: number | null;
  /** Mean model score (0–1) over model-scored transactions only; rules scores are never averaged in. */
  averageModelScore: number | null;
  priorityCounts: Record<RiskLevel, number>;
};

/** Summarize stored decisions. These counts are not fraud labels or model evaluation metrics. */
export function summarizeTransactions(transactions: readonly Transaction[]): TransactionMetrics {
  const total = transactions.length;
  const scored = transactions.filter((transaction) => transaction.assessment !== null);
  const model = scored.filter((transaction) => transaction.assessment?.assessorKind === "model");
  const nonClearDecisions = scored.filter((transaction) => transaction.status !== "Cleared").length;
  return {
    total,
    scored: scored.length,
    unscored: total - scored.length,
    modelScored: model.length,
    historicalRulesScored: scored.length - model.length,
    nonClearDecisions,
    nonClearSharePercent: scored.length > 0 ? Math.round((nonClearDecisions / scored.length) * 1000) / 10 : null,
    averageModelScore: model.length > 0 ? model.reduce((sum, transaction) => sum + (transaction.assessment?.score ?? 0), 0) / model.length : null,
    priorityCounts: {
      High: scored.filter((transaction) => transaction.risk === "High").length,
      Medium: scored.filter((transaction) => transaction.risk === "Medium").length,
      Low: scored.filter((transaction) => transaction.risk === "Low").length,
    },
  };
}

/** Trend points for model-scored transactions only; historical rules scores use another scale and are left out. */
export function modelTrendPoints(transactions: readonly Transaction[]): { t: number; score: number; id: string }[] {
  return transactions.flatMap((transaction) =>
    transaction.assessment?.assessorKind === "model"
      ? [{ t: Date.parse(transaction.timestamp), score: transaction.assessment.score, id: transaction.transactionId }]
      : [],
  );
}

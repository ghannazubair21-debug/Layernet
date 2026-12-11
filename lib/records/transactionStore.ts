"use client";

import { useMemo } from "react";
import { RISK_FOR_DECISION, STATUS_FOR_DECISION, type AssessmentView, type ModelUnavailable } from "@/lib/assessmentView";
import { transactionService } from "@/lib/transactionService";
import { TRANSACTIONS_UPDATED_EVENT } from "@/lib/transactionStorage";
import type { RecordedAnalysis, Transaction, TransactionRecord } from "@/lib/types";
import { useRecordsMode, type RecordsMode } from "./RecordsMode";
import { fetchServerTransactions, recordTransaction, requestRecordsJson } from "./serverRecords";

export interface AnalyzeAndSaveResult {
  analysis: RecordedAnalysis;
  notices: string[];
}

/** What the pages need from transaction history, independent of where it is stored. */
export interface TransactionStore {
  readonly mode: RecordsMode;
  list(): Promise<Transaction[]>;
  /** Scores (with the deployed model) and saves one transaction. Server mode throws DuplicateTransactionError for a repeated id. */
  analyzeAndSave(record: TransactionRecord): Promise<AnalyzeAndSaveResult>;
}

function notifyUpdated() {
  window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATED_EVENT));
}

const asScoringRecord = (record: TransactionRecord) => ({
  transactionId: record.transactionId,
  timestamp: record.timestamp,
  amount: record.amount,
  currency: record.currency ?? null,
  type: record.type,
  channel: record.channel ?? null,
  accountId: record.accountId ?? null,
});

/**
 * Dev-only browser-local mode (sign-in bypass): the same server model scores
 * the record against this browser's history of the same account
 * (/api/model/score, which stores nothing); the result is saved locally.
 */
const localStore: TransactionStore = {
  mode: "local",
  list: () => transactionService.list(),
  async analyzeAndSave(record) {
    const history = record.accountId ? (await transactionService.list()).filter((item) => item.accountId === record.accountId) : [];
    const scored = await requestRecordsJson<{ assessment: AssessmentView | null; unavailable: ModelUnavailable | null }>("/api/model/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ current: asScoringRecord(record), history: history.map(asScoringRecord) }),
    });
    const saved: Transaction = scored.assessment
      ? { ...record, assessment: scored.assessment, risk: RISK_FOR_DECISION[scored.assessment.decision], status: STATUS_FOR_DECISION[scored.assessment.decision] }
      : { ...record, assessment: null, unavailable: scored.unavailable ?? { modelVersion: null, reasons: [] }, risk: null, status: "Unscored" };
    await transactionService.save(saved);
    return {
      analysis: { transactionId: record.transactionId, assessment: scored.assessment, unavailable: scored.assessment ? null : saved.unavailable ?? null },
      notices: [],
    };
  },
};

const serverStore: TransactionStore = {
  mode: "server",
  list: () => fetchServerTransactions(),
  async analyzeAndSave(record) {
    const recorded = await recordTransaction(record);
    notifyUpdated();
    return recorded;
  },
};

export function transactionStoreFor(mode: RecordsMode): TransactionStore {
  return mode === "server" ? serverStore : localStore;
}

export function useTransactionStore(): TransactionStore {
  const mode = useRecordsMode();
  return useMemo(() => transactionStoreFor(mode), [mode]);
}

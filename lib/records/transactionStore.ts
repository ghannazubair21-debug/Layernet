"use client";

import { useMemo } from "react";
import { transactionService } from "@/lib/transactionService";
import { TRANSACTIONS_UPDATED_EVENT } from "@/lib/transactionStorage";
import type { AnalysisResult, Transaction, TransactionRecord } from "@/lib/types";
import { useRecordsMode, type RecordsMode } from "./RecordsMode";
import { fetchServerTransactions, recordTransaction } from "./serverRecords";

export interface AnalyzeAndSaveResult {
  analysis: AnalysisResult | null;
  notices: string[];
}

/** What the pages need from transaction history, independent of where it is stored. */
export interface TransactionStore {
  readonly mode: RecordsMode;
  list(): Promise<Transaction[]>;
  /** Scores and saves one transaction. Server mode throws DuplicateTransactionError for a repeated id. */
  analyzeAndSave(record: TransactionRecord): Promise<AnalyzeAndSaveResult>;
}

function notifyUpdated() {
  window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATED_EVENT));
}

const localStore: TransactionStore = {
  mode: "local",
  list: () => transactionService.list(),
  async analyzeAndSave(record) {
    const analysis = await transactionService.analyze(record);
    await transactionService.save({
      ...record,
      riskScore: analysis.riskScore,
      risk: analysis.risk,
      status: analysis.decision === "Clear" ? "Cleared" : analysis.decision === "Review" ? "Reviewed" : "Flagged",
    });
    return { analysis, notices: [] };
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

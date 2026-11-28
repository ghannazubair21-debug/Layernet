"use client";

import { useEffect, useState } from "react";
import { RecordsApiError } from "./records/serverRecords";
import { useTransactionStore } from "./records/transactionStore";
import { TRANSACTIONS_UPDATED_EVENT } from "./transactionStorage";
import type { Transaction } from "./types";

/**
 * Transaction history for the current records mode: the signed-in workspace
 * (server) or this browser's storage (local, dev test mode only).
 */
export function useStoredTransactions() {
  const store = useTransactionStore();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const syncTransactions = async () => {
      try {
        const stored = await store.list();
        if (active) {
          setTransactions([...stored].sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp)));
          setLoadError(null);
          setIsLoading(false);
        }
      } catch (error) {
        if (active) {
          setTransactions([]);
          setLoadError(
            store.mode === "server"
              ? error instanceof RecordsApiError ? error.message : "Saved records could not be loaded. Try again shortly."
              : "Saved transaction history could not be read. Existing local data was left unchanged.",
          );
          setIsLoading(false);
        }
      }
    };

    void syncTransactions();
    window.addEventListener(TRANSACTIONS_UPDATED_EVENT, syncTransactions);
    if (store.mode === "local") window.addEventListener("storage", syncTransactions);
    return () => {
      active = false;
      window.removeEventListener(TRANSACTIONS_UPDATED_EVENT, syncTransactions);
      window.removeEventListener("storage", syncTransactions);
    };
  }, [store]);

  return { transactions, isLoading, loadError, mode: store.mode };
}

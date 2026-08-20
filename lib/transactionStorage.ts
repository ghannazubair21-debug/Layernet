import type { Transaction } from './types';
import { MOCK_TRANSACTIONS } from './mockData';

const STORAGE_KEY = 'layernet-transactions';

function isClient() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function loadPersistedTransactions(): Transaction[] {
  if (!isClient()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Transaction[];
    // Validate shape lightly
    if (Array.isArray(parsed)) return parsed;
    return [];
  } catch (e) {
    console.warn('Failed to load persisted transactions', e);
    return [];
  }
}

export function loadTransactionsWithFallback(): Transaction[] {
  const persisted = loadPersistedTransactions();
  if (persisted.length > 0) return persisted;
  return MOCK_TRANSACTIONS.slice();
}

export function saveTransaction(tx: Transaction): void {
  if (!isClient()) return;
  try {
    const existing = loadPersistedTransactions();
    // Prepend new transaction so newest appear first
    const next = [tx, ...existing];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));

    // Notify other parts of the app (other tabs and same-window listeners)
    try {
      window.dispatchEvent(new CustomEvent('layernet:transactions-updated'));
    } catch {
      // ignore
    }
  } catch (e) {
    console.warn('Failed to save transaction', e);
  }
}

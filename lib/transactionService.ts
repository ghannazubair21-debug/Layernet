import { LocalStorageTransactionRepository } from "./transactionStorage";
import type { Transaction, TransactionRepository } from "./types";

/**
 * Browser-local history (dev-only sign-in bypass). Storage only: scores come
 * from the deployed model through the server (lib/records/transactionStore.ts);
 * nothing is scored in the browser.
 */
export class TransactionService {
  constructor(private readonly repository: TransactionRepository) {}

  list(): Promise<Transaction[]> {
    return this.repository.list();
  }

  save(transaction: Transaction): Promise<void> {
    return this.repository.save(transaction);
  }

  clear(): Promise<void> {
    return this.repository.clear();
  }
}

export const transactionService = new TransactionService(new LocalStorageTransactionRepository());

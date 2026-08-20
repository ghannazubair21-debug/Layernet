"use client";

import { useEffect, useMemo, useState } from 'react';
import type { Transaction } from '../../lib/types';
import { MOCK_TRANSACTIONS } from '../../lib/mockData';
import { loadPersistedTransactions } from '../../lib/transactionStorage';
import TransactionTable from '../../components/TransactionTable';

export default function HistoryPage() {
  // Start with deterministic mock data for SSR-safe initial render
  const [transactions, setTransactions] = useState<Transaction[]>(MOCK_TRANSACTIONS);
  const [query, setQuery] = useState('');

  useEffect(() => {
    // On client mount, load persisted transactions and listen for updates
    const persisted = loadPersistedTransactions();
    if (persisted.length > 0) setTimeout(() => setTransactions(persisted), 0);

    function onUpdate() {
      const latest = loadPersistedTransactions();
      if (latest.length > 0) setTimeout(() => setTransactions(latest), 0);
    }

    window.addEventListener('layernet:transactions-updated', onUpdate as EventListener);
    return () => window.removeEventListener('layernet:transactions-updated', onUpdate as EventListener);
  }, []);

  const filtered = useMemo(() => {
    if (!query) return transactions;
    const q = query.toLowerCase();
    return transactions.filter((t) =>
      String(t.amount).includes(q) || t.from.toLowerCase().includes(q) || t.to.toLowerCase().includes(q),
    );
  }, [transactions, query]);

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading">History</h2>
      <div>
        <label>
          Search
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <TransactionTable transactions={filtered} />
    </section>
  );
}

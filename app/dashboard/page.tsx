"use client";

import { useEffect, useMemo, useState } from 'react';
import type { Transaction } from '../../lib/types';
import { MOCK_TRANSACTIONS } from '../../lib/mockData';
import { loadPersistedTransactions } from '../../lib/transactionStorage';

function computeMetrics(transactions: Transaction[]) {
  const total = transactions.length;
  const fraudDetected = transactions.filter((t) => t.analysis.riskLabel === 'high').length;
  const avgRisk = total === 0 ? 0 : Math.round(transactions.reduce((s, t) => s + t.analysis.riskScore, 0) / total);
  const fraudRate = total === 0 ? 0 : Math.round((fraudDetected / total) * 100);
  return { total, fraudDetected, avgRisk, fraudRate };
}

export default function DashboardPage() {
  const [transactions, setTransactions] = useState<Transaction[]>(MOCK_TRANSACTIONS);

  useEffect(() => {
    const persisted = loadPersistedTransactions();
    if (persisted.length > 0) setTimeout(() => setTransactions(persisted), 0);

    function onUpdate() {
      const latest = loadPersistedTransactions();
      if (latest.length > 0) setTimeout(() => setTransactions(latest), 0);
    }

    window.addEventListener('layernet:transactions-updated', onUpdate as EventListener);
    return () => window.removeEventListener('layernet:transactions-updated', onUpdate as EventListener);
  }, []);

  const metrics = useMemo(() => computeMetrics(transactions), [transactions]);

  return (
    <section aria-labelledby="dashboard-heading">
      <h2 id="dashboard-heading">Dashboard</h2>
      <div style={{ display: 'flex', gap: 16 }}>
        <div>
          <h3>Total Transactions</h3>
          <div>{metrics.total}</div>
        </div>
        <div>
          <h3>Fraud Detected</h3>
          <div>{metrics.fraudDetected}</div>
        </div>
        <div>
          <h3>Average Risk</h3>
          <div>{metrics.avgRisk}</div>
        </div>
        <div>
          <h3>Fraud Rate</h3>
          <div>{metrics.fraudRate}%</div>
        </div>
      </div>
    </section>
  );
}

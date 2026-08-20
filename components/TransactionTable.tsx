"use client";

import type { Transaction } from '../lib/types';

export default function TransactionTable({ transactions }: { transactions: Transaction[] }) {
  if (!transactions || transactions.length === 0) return <div>No transactions</div>;

  return (
    <ul>
      {transactions.map((t) => (
        <li key={t.id} style={{ marginTop: 8 }}>
          <div>
            <strong>{t.analysis.riskLabel.toUpperCase()}</strong> — {t.amount} — {t.from} → {t.to}
          </div>
          <div style={{ fontSize: 12, color: '#666' }}>{t.timestamp}</div>
        </li>
      ))}
    </ul>
  );
}

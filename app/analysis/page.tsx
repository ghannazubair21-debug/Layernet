"use client";

import { useState } from 'react';
import type { FormEvent } from 'react';
import { analyzeTransactionInput } from '../../lib/fraudAnalysis';
import { saveTransaction } from '../../lib/transactionStorage';
import type { Transaction } from '../../lib/types';

export default function AnalysisPage() {
  const [amount, setAmount] = useState<number>(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleAnalyze(e?: FormEvent) {
    if (e) e.preventDefault();
    const input = { amount: Number(amount), from, to };
    const analysis = analyzeTransactionInput(input);

    const tx: Transaction = {
      id: `${Date.now()}-${Math.floor(Math.random() * 100000)}`,
      timestamp: new Date().toISOString(),
      amount: input.amount,
      from: input.from,
      to: input.to,
      analysis,
    };

    setResult(`Risk: ${analysis.riskLabel} (${analysis.riskScore})`);

    // Prevent duplicate saves from re-renders
    if (!saved) {
      saveTransaction(tx);
      setSaved(true);
      // small confirmation message
      setTimeout(() => setSaved(false), 3000);
    }
  }

  function handleReset() {
    setAmount(0);
    setFrom('');
    setTo('');
    setResult(null);
    setSaved(false);
  }

  return (
    <section aria-labelledby="analysis-heading">
      <h2 id="analysis-heading">Analyze Transaction</h2>
      <form onSubmit={handleAnalyze}>
        <div>
          <label>
            Amount
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
        </div>
        <div>
          <label>
            From
            <input value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
        </div>
        <div>
          <label>
            To
            <input value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>

        <div style={{ marginTop: 8 }}>
          <button type="submit">Analyze Transaction</button>
          <button type="button" onClick={handleReset} style={{ marginLeft: 8 }}>
            Reset
          </button>
        </div>
      </form>

      {result && (
        <div style={{ marginTop: 12 }}>
          <strong>{result}</strong>
        </div>
      )}

      {saved && (
        <div aria-live="polite" style={{ marginTop: 8 }}>
          Transaction saved to history.
        </div>
      )}
    </section>
  );
}

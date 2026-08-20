import type { AnalysisResult } from './types';

// Deterministic, hydration-safe fraud analysis algorithm.
// Avoids randomness and date-dependent behavior during module initialization.
export function analyzeTransactionInput(input: {
  amount: number;
  from: string;
  to: string;
}): AnalysisResult {
  const { amount, from } = input;

  // Base score proportional to amount in a predictable, deterministic way
  const base = Math.min(100, Math.floor((amount / 1000) * 50));

  // Heuristics about sender
  let senderRisk = 0;
  if (from && /susp|fraud|bad/i.test(from)) {
    senderRisk += 30;
  }

  const riskScore = Math.min(100, base + senderRisk);

  let riskLabel: AnalysisResult['riskLabel'] = 'low';
  if (riskScore >= 70) riskLabel = 'high';
  else if (riskScore >= 30) riskLabel = 'medium';

  const reasons: string[] = [];
  if (base > 0) reasons.push('Amount elevated compared to baseline');
  if (senderRisk > 0) reasons.push('Sender pattern matched known risk indicators');

  if (reasons.length === 0) reasons.push('No strong risk indicators found');

  return { riskScore, riskLabel, reasons };
}

import React from "react";
import { formatScore, scoreMeaning, type AssessmentView, type ModelUnavailable } from "@/lib/assessmentView";
import { formatAmount } from "@/lib/currency";
import { cn } from "@/lib/utils";

const fmt = (value: number, digits = 3) => value.toFixed(digits);
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${fmt(Math.abs(value))}`;

/** Why a transaction has no model score. */
export function UnavailableNotice({ unavailable }: { unavailable: ModelUnavailable | null | undefined }) {
  return (
    <div role="status" className="rounded-xl border border-[var(--warning)] bg-[var(--warning-tint)] p-3 text-sm text-[var(--warning-text)]">
      <p className="font-semibold">Model score unavailable — no risk score was produced.</p>
      {unavailable?.reasons.length ? (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
          {unavailable.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      ) : null}
      {unavailable?.modelVersion ? <p className="mt-1.5 text-xs">Model: {unavailable.modelVersion}</p> : null}
    </div>
  );
}

/** Horizontal bar for one signed contribution, scaled to the largest |value| shown. */
function ContributionBar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.min(100, (Math.abs(value) / max) * 100) : 0;
  return (
    <div className="relative h-2 w-full rounded-full bg-[var(--surface-strong)]" aria-hidden="true">
      <div
        className={cn("absolute top-0 h-2 rounded-full", value >= 0 ? "left-1/2 bg-[var(--danger)]" : "right-1/2 bg-[var(--success)]")}
        style={{ width: `${width / 2}%` }}
      />
    </div>
  );
}

/**
 * Who scored the transaction, the score on its own scale, and — for model
 * assessments — the stored model evidence: Shapley contributions of the input
 * groups and account history, the earlier transactions that moved the score,
 * and the threshold rule behind the decision.
 */
export default function AssessmentDetails({ assessment, currency, compact = false }: { assessment: AssessmentView; currency?: string; compact?: boolean }) {
  const explanation = assessment.explanation;
  const maxContribution = explanation ? Math.max(...explanation.contributions.map((c) => Math.abs(c.shapley)), 1e-9) : 0;
  const topHistory = explanation
    ? [...explanation.history].sort((a, b) => Math.abs(b.occlusionEffect) - Math.abs(a.occlusionEffect)).slice(0, compact ? 3 : 5)
    : [];
  const maxHistory = Math.max(...topHistory.map((h) => Math.abs(h.occlusionEffect)), 1e-9);

  return (
    <section aria-label="Assessment details" className="space-y-4 text-sm">
      <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
        <div><dt className="layernet-label">Scored by</dt><dd className="text-[var(--text)]">{assessment.assessorLabel}</dd></div>
        <div><dt className="layernet-label">Score</dt><dd className="ln-data text-[var(--text)]">{formatScore(assessment)}</dd></div>
        {assessment.modelVersion ? (
          <div className="sm:col-span-2"><dt className="layernet-label">Model version</dt><dd className="ln-data break-all text-[var(--text)]">{assessment.modelVersion}</dd></div>
        ) : null}
        {assessment.artifactSha256 && !compact ? (
          <div className="sm:col-span-2"><dt className="layernet-label">Artifact SHA-256</dt><dd className="ln-data break-all text-xs text-[var(--muted-text)]">{assessment.artifactSha256}</dd></div>
        ) : null}
      </dl>
      <p className="text-xs text-[var(--muted-text)]">{scoreMeaning(assessment)}</p>

      {explanation ? (
        <>
          <p className="text-[var(--text)]">{explanation.decisionRationale}</p>
          <div>
            <h4 className="layernet-label mb-1.5">What moved the score (exact Shapley values, log-odds)</h4>
            <p className="mb-2 text-xs text-[var(--muted-text)]">
              Starting from the model&apos;s reference input (score {fmt(explanation.referenceProbability)}), each part adds or removes log-odds;
              the parts sum to the final score&apos;s log-odds. Red raised the score, green lowered it.
            </p>
            <ul className="space-y-1.5">
              {[...explanation.contributions].sort((a, b) => Math.abs(b.shapley) - Math.abs(a.shapley)).map((c) => (
                <li key={c.player} className="grid grid-cols-[8.5rem_1fr_4.5rem] items-center gap-2">
                  <span className="text-[var(--text)]">{c.label}</span>
                  <ContributionBar value={c.shapley} max={maxContribution} />
                  <span className="ln-data text-right text-xs text-[var(--text)]">{signed(c.shapley)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="layernet-label mb-1.5">Account history</h4>
            <p className="text-xs text-[var(--muted-text)]">
              {explanation.historyUsed} earlier transaction{explanation.historyUsed === 1 ? "" : "s"} used as model input
              {explanation.historyAvailable !== explanation.historyUsed ? ` (of ${explanation.historyAvailable} recorded for this account)` : ""}.
            </p>
            {explanation.historyExcluded.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-xs text-[var(--muted-text)]">
                {explanation.historyExcluded.map((item) => <li key={item.reason}>{item.count} not used: {item.reason}</li>)}
              </ul>
            ) : null}
            {topHistory.length > 0 ? (
              <>
                <p className="mt-2 text-xs text-[var(--muted-text)]">Earlier transactions whose removal would change the score most (occlusion, log-odds):</p>
                <ul className="mt-1.5 space-y-1.5">
                  {topHistory.map((h) => (
                    <li key={h.sourceTransactionId} className="grid grid-cols-[1fr_6rem_4.5rem] items-center gap-2">
                      <span className="text-xs text-[var(--text)]">
                        <span className="ln-data">{h.sourceTransactionId}</span> · {fmt(h.hoursBeforeCurrent, 1)} h earlier · {formatAmount(h.amount, currency)} · {h.channel}
                      </span>
                      <ContributionBar value={h.occlusionEffect} max={maxHistory} />
                      <span className="ln-data text-right text-xs text-[var(--text)]">{signed(h.occlusionEffect)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
          {!compact ? (
            <p className="text-[11px] text-[var(--muted-text)]">
              Method: {explanation.method}. Shapley efficiency gap {explanation.efficiencyGap.toExponential(1)}. Attention weights are not used.
            </p>
          ) : null}
        </>
      ) : assessment.factors.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-[var(--text)]">{assessment.factors.map((f) => <li key={f}>{f}</li>)}</ul>
      ) : null}

      {assessment.limitations.length > 0 && !compact ? (
        <div>
          <h4 className="layernet-label mb-1">Limitations</h4>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-[var(--muted-text)]">{assessment.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      ) : null}
    </section>
  );
}

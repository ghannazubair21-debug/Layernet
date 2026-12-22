import React from "react";
import { formatScore, scoreMeaning, type AssessmentView, type ModelUnavailable } from "@/lib/assessmentView";
import { formatAmount } from "@/lib/currency";
import { cn } from "@/lib/utils";

const fmt = (value: number, digits = 3) => value.toFixed(digits);
const signed = (value: number) => `${value >= 0 ? "+" : "−"}${fmt(Math.abs(value))}`;

/** One plain sentence per decision, for the analyst. */
export const DECISION_SUMMARY: Record<AssessmentView["decision"], string> = {
  Block: "Block: this transaction looks very unusual for this account.",
  Review: "Review: this transaction looks somewhat unusual. Check it before it goes through.",
  Clear: "Clear: the risk model found nothing unusual.",
};

/**
 * A contribution in words. The values are log-odds; the bands are fixed and
 * only describe size (they are not thresholds of the model).
 */
export function effectInWords(value: number): string {
  const size = Math.abs(value);
  if (size < 0.05) return "made almost no difference";
  const amount = size >= 2 ? "a lot" : size >= 0.5 ? "somewhat" : "a little";
  return `${value > 0 ? "raised" : "lowered"} the risk ${amount}`;
}

/** The one thing that raised the risk most, for lists. Null when nothing did or nothing was recorded. */
export function mainReason(assessment: AssessmentView | null): string | null {
  const top = [...(assessment?.explanation?.contributions ?? [])].sort((a, b) => b.shapley - a.shapley)[0];
  return top && top.shapley >= 0.05 ? `${top.label} ${effectInWords(top.shapley)}` : null;
}

function hoursInWords(hours: number): string {
  if (hours < 1) return "less than an hour earlier";
  if (hours < 48) return `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"} earlier`;
  return `${Math.round(hours / 24)} days earlier`;
}

const CHANNEL_WORDS: Record<string, string> = { pos: "POS", web: "Web", unknown: "channel not given" };

/** Why a transaction has no model score. */
export function UnavailableNotice({ unavailable }: { unavailable: ModelUnavailable | null | undefined }) {
  return (
    <div role="status" className="rounded-xl border border-[var(--warning)] bg-[var(--warning-tint)] p-3 text-sm text-[var(--warning-text)]">
      <p className="font-semibold">No risk score: the risk model could not check this transaction.</p>
      {unavailable?.reasons.length ? (
        <>
          <p className="mt-1.5">Why:</p>
          <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
            {unavailable.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </>
      ) : null}
      <p className="mt-1.5 text-xs">The transaction is still saved, and you can review it yourself.</p>
      {unavailable?.modelVersion ? <p className="mt-1 text-xs opacity-80">Model version: {unavailable.modelVersion}</p> : null}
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
 * The risk score explained for an analyst first: the decision in one sentence,
 * the main reasons in words, and the earlier transactions that mattered. The
 * full stored evidence (model version, artifact hash, exact Shapley and
 * occlusion values, method, threshold rule and limitations) stays available
 * under "Technical details".
 */
export default function AssessmentDetails({ assessment, currency, compact = false }: { assessment: AssessmentView; currency?: string; compact?: boolean }) {
  const explanation = assessment.explanation;
  const contributions = explanation ? [...explanation.contributions].sort((a, b) => Math.abs(b.shapley) - Math.abs(a.shapley)) : [];
  const maxContribution = explanation ? Math.max(...contributions.map((c) => Math.abs(c.shapley)), 1e-9) : 0;
  const topHistory = explanation
    ? [...explanation.history].sort((a, b) => Math.abs(b.occlusionEffect) - Math.abs(a.occlusionEffect)).slice(0, compact ? 3 : 5)
    : [];
  const maxHistory = Math.max(...topHistory.map((h) => Math.abs(h.occlusionEffect)), 1e-9);

  return (
    <section aria-label="Assessment details" className="space-y-4 text-sm">
      {assessment.assessorKind === "model" ? (
        <p className="font-medium text-[var(--text)]">{DECISION_SUMMARY[assessment.decision]}</p>
      ) : null}
      <p className="text-xs text-[var(--muted-text)]">{scoreMeaning(assessment)}</p>

      {explanation ? (
        <>
          <div>
            <h4 className="layernet-label mb-1.5">Why this score</h4>
            <ul className="space-y-1.5">
              {contributions.map((c) => (
                <li key={c.player} className="grid grid-cols-[8.5rem_1fr_9.5rem] items-center gap-2">
                  <span className="text-[var(--text)]">{c.label}</span>
                  <ContributionBar value={c.shapley} max={maxContribution} />
                  <span className="text-right text-xs text-[var(--text)]">{effectInWords(c.shapley)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-[var(--muted-text)]">Red raised the risk, green lowered it.</p>
          </div>
          <div>
            <h4 className="layernet-label mb-1.5">This account&apos;s earlier transactions</h4>
            <p className="text-xs text-[var(--muted-text)]">
              {explanation.historyUsed === 0
                ? "No earlier transactions of this account were available, so the model looked at this transaction alone."
                : `The model compared this transaction with ${explanation.historyUsed} earlier transaction${explanation.historyUsed === 1 ? "" : "s"} of the same account${
                    explanation.historyAvailable !== explanation.historyUsed ? ` (${explanation.historyAvailable} on record)` : ""
                  }.`}
            </p>
            {explanation.historyExcluded.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-xs text-[var(--muted-text)]">
                {explanation.historyExcluded.map((item) => <li key={item.reason}>{item.count} not used: {item.reason}</li>)}
              </ul>
            ) : null}
            {topHistory.length > 0 ? (
              <>
                <p className="mt-2 text-xs text-[var(--muted-text)]">The earlier transactions that mattered most:</p>
                <ul className="mt-1.5 space-y-1.5">
                  {topHistory.map((h) => (
                    <li key={h.sourceTransactionId} className="grid grid-cols-[1fr_6rem_9.5rem] items-center gap-2">
                      <span className="text-xs text-[var(--text)]">
                        <span className="ln-data">{h.sourceTransactionId}</span> · {hoursInWords(h.hoursBeforeCurrent)} · {formatAmount(h.amount, currency)} · {CHANNEL_WORDS[h.channel] ?? h.channel}
                      </span>
                      <ContributionBar value={h.occlusionEffect} max={maxHistory} />
                      <span className="text-right text-xs text-[var(--text)]">{effectInWords(h.occlusionEffect)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </>
      ) : assessment.factors.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-[var(--text)]">{assessment.factors.map((f) => <li key={f}>{f}</li>)}</ul>
      ) : null}

      <details className="rounded-lg border border-[var(--border)] px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-[var(--muted-text)]">Technical details</summary>
        <div className="mt-3 space-y-3">
          <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
            <div><dt className="layernet-label">Scored by</dt><dd className="text-[var(--text)]">{assessment.assessorLabel}</dd></div>
            <div><dt className="layernet-label">Score</dt><dd className="ln-data text-[var(--text)]">{assessment.assessorKind === "model" ? fmt(assessment.score, 6) : formatScore(assessment)}</dd></div>
            {assessment.modelVersion ? (
              <div className="sm:col-span-2"><dt className="layernet-label">Model version</dt><dd className="ln-data break-all text-[var(--text)]">{assessment.modelVersion}</dd></div>
            ) : null}
            {assessment.artifactSha256 && !compact ? (
              <div className="sm:col-span-2"><dt className="layernet-label">Artifact SHA-256</dt><dd className="ln-data break-all text-xs text-[var(--muted-text)]">{assessment.artifactSha256}</dd></div>
            ) : null}
          </dl>
          {explanation ? (
            <>
              <p className="text-xs text-[var(--text)]">{explanation.decisionRationale}</p>
              <div>
                <h4 className="layernet-label mb-1">Exact Shapley values (log-odds)</h4>
                <p className="mb-1.5 text-xs text-[var(--muted-text)]">
                  Starting from the model&apos;s reference input (score {fmt(explanation.referenceProbability)}), each part adds or removes log-odds; the parts sum to the final score&apos;s log-odds.
                </p>
                <ul className="space-y-0.5 text-xs">
                  {contributions.map((c) => (
                    <li key={c.player} className="flex justify-between gap-2"><span>{c.label}</span><span className="ln-data">{signed(c.shapley)}</span></li>
                  ))}
                </ul>
              </div>
              {topHistory.length > 0 ? (
                <div>
                  <h4 className="layernet-label mb-1">History occlusion (log-odds)</h4>
                  <ul className="space-y-0.5 text-xs">
                    {topHistory.map((h) => (
                      <li key={h.sourceTransactionId} className="flex justify-between gap-2">
                        <span className="ln-data">{h.sourceTransactionId} · {fmt(h.hoursBeforeCurrent, 1)} h earlier</span><span className="ln-data">{signed(h.occlusionEffect)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {!compact ? (
                <p className="text-[11px] text-[var(--muted-text)]">
                  Method: {explanation.method}. Shapley efficiency gap {explanation.efficiencyGap.toExponential(1)}. Attention weights are not used.
                </p>
              ) : null}
            </>
          ) : null}
          {assessment.limitations.length > 0 && !compact ? (
            <div>
              <h4 className="layernet-label mb-1">Limitations</h4>
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-[var(--muted-text)]">{assessment.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          ) : null}
        </div>
      </details>
    </section>
  );
}

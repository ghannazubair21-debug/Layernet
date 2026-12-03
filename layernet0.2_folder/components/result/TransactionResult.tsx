"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, ScanSearch } from "lucide-react";
import DecisionBadge from "@/components/DecisionBadge";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import RiskBadge from "@/components/RiskBadge";
import ScoreIndicator from "@/components/ScoreIndicator";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { NOTICE_STORAGE_PREFIX } from "@/components/analysis/TransactionForm";
import type { TransactionDetail } from "@/lib/client/types";
import { useApi } from "@/lib/client/useApi";
import { formatAmount } from "@/lib/currency";
import { formatUtc } from "@/lib/format";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b border-[var(--border)] py-2 last:border-0">
      <dt className="text-sm text-[var(--muted-text)]">{label}</dt>
      <dd className="text-sm font-medium text-[var(--text)]">{value}</dd>
    </div>
  );
}

const yesNo = (value: boolean | null) => (value === null ? "Unavailable" : value ? "Yes" : "No");
const unavailable = <span className="font-normal text-[var(--muted-text)]">Unavailable</span>;

function BehaviourPanel({ detail }: { detail: TransactionDetail }) {
  const b = detail.behaviour;
  const currency = detail.transaction.currency;
  return (
    <Panel title="Behavioural context" subtitle="Display context for the analyst — not used to compute the score" className="ln-enter">
      {!b.accountSupplied ? (
        <p className="text-sm text-[var(--muted-text)]">
          No account ID was recorded with this transaction, so personal history and velocity are unavailable. Add an account ID
          when analysing to compare a transaction with the same account&apos;s earlier transactions.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-[var(--muted-text)]">
            Compared with <strong className="text-[var(--text)]">{b.historicalTransactionCount}</strong> earlier transaction
            {b.historicalTransactionCount === 1 ? "" : "s"} you saved for the same account (matched by its pseudonymised
            reference, strictly before this transaction&apos;s time). Amount statistics use only earlier transactions in {currency}.
            {b.historicalTransactionCount === 0
              ? " This is the first saved transaction for this account, so history-based values are not available yet."
              : ""}
          </p>
          <dl>
            <Row label="First / last earlier activity" value={b.firstObservedAt ? `${formatUtc(b.firstObservedAt)} → ${formatUtc(b.lastObservedAt ?? b.firstObservedAt)}` : unavailable} />
            <Row label="Average earlier amount" value={b.averageAmount === null ? unavailable : formatAmount(b.averageAmount, currency)} />
            <Row label="Amount z-score vs history" value={b.amountZScore === null ? unavailable : b.amountZScore.toFixed(2)} />
            <Row label="Minutes since previous transaction" value={b.minutesSincePreviousTransaction === null ? unavailable : Math.round(b.minutesSincePreviousTransaction).toLocaleString("en-US")} />
            <Row label="Transactions in prior 1 hour / 24 hours" value={`${b.transactionsLastHour ?? "–"} / ${b.transactionsLast24Hours ?? "–"}`} />
            <Row label="Amount in prior 24 hours" value={b.amountLast24Hours === null ? unavailable : formatAmount(b.amountLast24Hours, currency)} />
            <Row label="Usual location / channel" value={`${b.mostCommonLocation ?? "–"} / ${b.mostCommonChannel ?? "–"}`} />
            <Row label="Location / channel / device changed" value={`${yesNo(b.locationChanged)} / ${yesNo(b.channelChanged)} / ${yesNo(b.deviceChanged)}`} />
          </dl>
        </>
      )}
      <p className="mt-3 text-xs text-[var(--muted-text)]">
        These features are computed on the server for the analyst&apos;s information only. The rules baseline v1.1 does not add
        them to the score.
      </p>
    </Panel>
  );
}

export default function TransactionResult({ id, justSaved }: { id: string; justSaved: boolean }) {
  const state = useApi<TransactionDetail>(`/api/transactions/${encodeURIComponent(id)}`);
  const [notices, setNotices] = useState<string[]>([]);

  // Arriving from the form: start at the top of the result, not at the form's scroll position.
  useEffect(() => {
    if (justSaved) window.scrollTo({ top: 0 });
  }, [justSaved]);

  useEffect(() => {
    const key = `${NOTICE_STORAGE_PREFIX}${id}`;
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    sessionStorage.removeItem(key);
    try {
      const parsed: unknown = JSON.parse(raw);
      // Reading a one-time hand-off from sessionStorage after mount.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (Array.isArray(parsed)) setNotices(parsed.filter((item): item is string => typeof item === "string"));
    } catch {
      // Ignore a malformed hand-off.
    }
  }, [id]);

  const back = (
    <Link href="/history" className="layernet-button px-3 py-2 text-sm">
      <ArrowLeft aria-hidden="true" className="size-4" /> History
    </Link>
  );

  if (state.status === "loading") {
    return (
      <section className="space-y-5">
        <PageHeader eyebrow="Fraud analysis" title="Transaction result" actions={back} />
        <Panel>
          <SkeletonRows rows={5} />
        </Panel>
      </section>
    );
  }
  if (state.status === "error") {
    return (
      <section className="space-y-5">
        <PageHeader eyebrow="Fraud analysis" title="Transaction result" actions={back} />
        <Panel>
          <ErrorState
            title={state.error.status === 404 ? "Transaction not found" : "Could not load this transaction"}
            message={state.error.status === 404 ? "This transaction does not exist in your records." : state.error.message}
            onRetry={state.error.status === 404 ? undefined : state.retry}
          />
        </Panel>
      </section>
    );
  }

  const { transaction: tx, assessment, explanation } = state.data;
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Fraud analysis · result"
        title={tx.transactionId}
        subtitle={`${tx.type} of ${formatAmount(tx.amount, tx.currency)} · ${formatUtc(tx.eventTime)}`}
        actions={
          <>
            {back}
            <Link href="/analysis" className="layernet-button layernet-button--primary px-3 py-2 text-sm">
              <ScanSearch aria-hidden="true" className="size-4" /> Analyze another
            </Link>
          </>
        }
      />

      {justSaved ? (
        <p role="status" className="ln-enter flex items-center gap-2 rounded-lg bg-[var(--success-tint)] px-4 py-3 text-sm font-medium text-[var(--success-text)]">
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
          Transaction validated, scored on the server and saved to the database. It now appears in your History and Dashboard.
        </p>
      ) : null}
      {notices.length ? (
        <ul role="status" className="space-y-1 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--text)]">
          {notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <Panel title="Risk assessment" className="ln-enter">
            <div className="flex flex-col items-center gap-5 rounded-lg bg-[var(--surface-strong)] p-5 sm:flex-row">
              <ScoreIndicator score={assessment.score} size={170} />
              <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <span className="text-sm text-[var(--muted-text)]">Risk level</span>
                  <RiskBadge risk={tx.risk} />
                  <span className="text-sm text-[var(--muted-text)]">Decision</span>
                  <DecisionBadge decision={assessment.decision} />
                </div>
                <p className="ln-data text-xl font-bold text-[var(--primary)]">Priority score {assessment.score}/100</p>
                <p className="text-sm text-[var(--muted-text)]">{explanation.scoreMeaning}</p>
                <p className="text-xs text-[var(--muted-text)]">
                  Bands: 0–59 Clear (Low) · 60–84 Needs review (Medium) · 85–100 Block (High)
                </p>
              </div>
            </div>
            <div className="mt-5">
              <h3 className="layernet-label mb-2">Score contributions</h3>
              <ul className="space-y-1.5">
                {assessment.factors.map((factor) => (
                  <li key={factor} className="flex gap-2 text-sm text-[var(--text)]">
                    <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--rose-gold)]" />
                    {factor}
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-5 rounded-lg border-l-2 border-[var(--rose-gold)] bg-[var(--rose-tint)] px-4 py-3">
              <p className="layernet-label">Recommended action</p>
              <p className="mt-1 text-sm text-[var(--text)]">{explanation.recommendation}</p>
            </div>
          </Panel>
          <BehaviourPanel detail={state.data} />
        </div>

        <div className="space-y-4 lg:col-span-5">
          <Panel title="Saved transaction" className="ln-enter">
            <dl>
              <Row label="Transaction ID" value={<span className="ln-data">{tx.transactionId}</span>} />
              <Row label="Amount" value={<span className="ln-data">{formatAmount(tx.amount, tx.currency)}</span>} />
              <Row label="Type / channel" value={`${tx.type} / ${tx.channel ?? "–"}`} />
              <Row label="Location" value={tx.location ?? "–"} />
              <Row label="Timestamp" value={formatUtc(tx.eventTime)} />
              <Row label="Account / device recorded" value={`${tx.hasAccountRef ? "Yes (pseudonymised)" : "No"} / ${tx.hasDeviceRef ? "Yes (pseudonymised)" : "No"}`} />
              <Row label="Saved at" value={formatUtc(tx.ingestedAt)} />
            </dl>
          </Panel>
          <Panel title="Assessment record" subtitle="Stored with the transaction; never edited afterwards" className="ln-enter">
            <dl>
              <Row label="Method" value={`${assessment.assessor.name} v${assessment.assessor.version}`} />
              <Row label="Computed" value="On the server" />
              <Row label="Score semantics" value="Uncalibrated heuristic (0–100)" />
              <Row label="Assessed at" value={formatUtc(assessment.assessedAt)} />
              <Row label="Input fingerprint (SHA-256)" value={<span className="ln-data break-all text-xs">{assessment.inputSha256.slice(0, 16)}…</span>} />
            </dl>
          </Panel>
          <details className="layernet-card ln-enter">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-[var(--text)]">Method limitations</summary>
            <ul className="space-y-1.5 border-t border-[var(--border)] px-4 py-3 text-sm text-[var(--muted-text)]">
              {assessment.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          </details>
          <details className="layernet-card ln-enter">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-[var(--text)]">Explanation</summary>
            <p className="border-t border-[var(--border)] px-4 py-3 text-sm text-[var(--muted-text)]">{explanation.summary}</p>
          </details>
        </div>
      </div>
    </section>
  );
}

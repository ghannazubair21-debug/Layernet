"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, ShieldAlert } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import EmptyState from "@/components/EmptyState";
import RiskBadge from "@/components/RiskBadge";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { BarBreakdown, DonutChart, TrendChart } from "@/components/charts";
import { modelTrendPoints, summarizeTransactions } from "@/lib/transactionMetrics";
import { formatScore } from "@/lib/assessmentView";
import { useStoredTransactions } from "@/lib/useStoredTransactions";
import ListCapNotice from "@/components/ListCapNotice";

function countBy(values: (string | undefined)[]): { label: string; value: number }[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value && value.trim() ? value : "Unavailable";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export default function Page() {
  const { transactions, isLoading, loadError, mode } = useStoredTransactions();
  const metrics = summarizeTransactions(transactions);
  const highPriority = transactions.filter((t) => t.risk === "High");

  const trendPoints = useMemo(
    () => modelTrendPoints(transactions),
    [transactions],
  );
  const typeBreakdown = useMemo(() => countBy(transactions.map((t) => t.type)), [transactions]);
  const channelBreakdown = useMemo(() => countBy(transactions.map((t) => t.channel)), [transactions]);

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Investigation"
        title="Analytics"
        subtitle="Summaries of stored model decisions. Historical rules decisions are counted separately and never mixed into model averages."
      />

      <ListCapNotice mode={mode} count={transactions.length} />

      {loadError ? <p role="alert" className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--text)]">{loadError} Analytics are unavailable until the saved records can be read.</p> : null}

      <p className="ln-enter rounded-lg border-l-2 border-[var(--rose-gold)] bg-[var(--rose-tint)] px-4 py-3 text-sm text-[var(--muted-text)]">
        These summaries count stored decisions from the account-history Transformer (and any historical rules decisions,
        labelled as such). There are no ground-truth fraud labels here, so this page does not report fraud rates or model
        performance; the model&apos;s offline evaluation lives in the ML reports.
      </p>

      <div className="grid gap-4 lg:grid-cols-12">
        <Panel
          title="Model score trend"
          subtitle={loadError ? "Saved analyses unavailable" : `${metrics.modelScored} model-scored of ${transactions.length} · all time`}
          className="ln-enter lg:col-span-8"
        >
          {isLoading ? <SkeletonRows rows={3} /> : <TrendChart points={trendPoints} height={250} />}
        </Panel>

        <Panel title="Risk distribution" className="ln-enter lg:col-span-4">
          {isLoading ? (
            <SkeletonRows rows={3} />
          ) : (
            <DonutChart
              data={[
                { label: "Low", value: metrics.priorityCounts.Low, color: "var(--success)" },
                { label: "Medium", value: metrics.priorityCounts.Medium, color: "var(--warning)" },
                { label: "High", value: metrics.priorityCounts.High, color: "var(--danger)" },
              ]}
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Panel title="Non-clear decisions" className="ln-enter">
          <p className="ln-data text-3xl font-semibold text-[var(--text)]">{loadError ? "—" : metrics.nonClearDecisions}</p>
          <p className="mt-2 text-xs text-[var(--muted-text)]">Stored decisions marked Review or Block.</p>
        </Panel>
        <Panel title="Saved analyses" className="ln-enter">
          <p className="ln-data text-3xl font-semibold text-[var(--text)]">{loadError ? "—" : metrics.total}</p>
          <p className="mt-2 text-xs text-[var(--muted-text)]">Stored by this browser.</p>
        </Panel>
        <Panel title="Mean model score" className="ln-enter">
          <p className="ln-data text-3xl font-semibold text-[var(--primary)]">{loadError || metrics.averageModelScore === null ? "—" : metrics.averageModelScore.toFixed(3)}</p>
          <p className="mt-2 text-xs text-[var(--muted-text)]">
            {loadError ? "History unavailable." : `Over ${metrics.modelScored} model-scored transactions; ${metrics.unscored} not scored, ${metrics.historicalRulesScored} historical rules.`}
          </p>
        </Panel>
        <Panel title="High-priority share" className="ln-enter">
          <p className="ln-data text-3xl font-semibold text-[var(--danger)]">
            {loadError ? "—" : `${metrics.total ? Math.round((metrics.priorityCounts.High / metrics.total) * 100) : 0}%`}
          </p>
          <p className="mt-2 text-xs text-[var(--muted-text)]">
            {loadError ? "History unavailable." : `${metrics.priorityCounts.High} of ${metrics.total} saved records rated High.`}
          </p>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <Panel title="Transaction type breakdown" className="ln-enter lg:col-span-4">
          {isLoading ? <SkeletonRows rows={3} /> : <BarBreakdown items={typeBreakdown} />}
        </Panel>
        <Panel title="Channel breakdown" className="ln-enter lg:col-span-4">
          {isLoading ? <SkeletonRows rows={3} /> : <BarBreakdown items={channelBreakdown} />}
        </Panel>

        <Panel
          title="High-priority watchlist"
          className="ln-enter lg:col-span-4"
          actions={
            <Link href="/history" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)] hover:text-[var(--primary-hover)]">
              History <ArrowRight aria-hidden="true" className="size-3" />
            </Link>
          }
          bodyClassName="p-0"
        >
          {isLoading ? (
            <div className="p-4"><SkeletonRows rows={3} /></div>
          ) : highPriority.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No high-priority decisions"
              subtitle="No saved analyses are rated High priority."
            />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {highPriority.slice(0, 8).map((t) => (
                <li key={t.transactionId} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="ln-data truncate text-sm text-[var(--text)]">{t.transactionId}</p>
                    <p className="truncate text-xs text-[var(--muted-text)]">{t.location ?? "Location unavailable"}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <RiskBadge risk={t.risk} />
                    <span className="ln-data text-sm font-medium text-[var(--text)]">{formatScore(t.assessment)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Current model inputs" className="ln-enter">
        <p className="text-sm text-[var(--muted-text)]">
          Amount, clock time (UTC), day of week, channel (POS / Web / not provided) and up to 32 earlier transactions of
          the same account. Location, device and merchant are not model inputs. Only USD Purchase transactions are scored.
        </p>
      </Panel>
    </section>
  );
}

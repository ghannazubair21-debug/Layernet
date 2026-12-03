"use client";

import Link from "next/link";
import { ArrowRight, Ban, Gauge, ListChecks, ScanSearch, ShieldAlert } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import StatCard from "@/components/StatCard";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { DonutChart } from "@/components/charts";
import TransactionTable from "@/components/history/TransactionTable";
import type { AnalyticsSummary, TransactionList } from "@/lib/client/types";
import { useApi } from "@/lib/client/useApi";

export default function DashboardPage() {
  const summary = useApi<AnalyticsSummary>("/api/analytics");
  const recent = useApi<TransactionList>("/api/transactions?limit=6");

  const analyze = (
    <Link href="/analysis" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
      <ScanSearch aria-hidden="true" className="size-4" /> Analyze transaction
    </Link>
  );

  return (
    <section className="space-y-5">
      <PageHeader eyebrow="Overview" title="Dashboard" subtitle="A summary of the transactions you have analysed and saved." actions={analyze} />

      {summary.status === "error" ? (
        <Panel>
          <ErrorState message={summary.error.message} onRetry={summary.retry} />
        </Panel>
      ) : (
        <div className="ln-enter-stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summary.status === "loading" ? (
            Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="layernet-card p-4">
                <SkeletonRows rows={1} />
              </div>
            ))
          ) : (
            <>
              <StatCard label="Saved analyses" value={summary.data.total} hint="All transactions in your records" icon={ListChecks} />
              <StatCard label="Needs review" value={summary.data.byDecision.Review} hint="Score 60–84 (Medium)" icon={ShieldAlert} tone="warning" />
              <StatCard label="Block" value={summary.data.byDecision.Block} hint="Score 85–100 (High)" icon={Ban} tone="high" />
              <StatCard
                label="Mean priority score"
                value={summary.data.averageScore ?? "—"}
                hint="Uncalibrated heuristic, not a probability"
                icon={Gauge}
                tone="neutral"
              />
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        <Panel
          title="Recent transactions"
          className="ln-enter lg:col-span-8"
          bodyClassName="p-0"
          actions={
            <Link href="/history" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)] hover:text-[var(--primary-hover)]">
              View all history <ArrowRight aria-hidden="true" className="size-3" />
            </Link>
          }
        >
          {recent.status === "loading" ? (
            <div className="p-4">
              <SkeletonRows rows={4} />
            </div>
          ) : recent.status === "error" ? (
            <ErrorState message={recent.error.message} onRetry={recent.retry} />
          ) : recent.data.items.length === 0 ? (
            <EmptyState
              icon={ScanSearch}
              title="No transactions yet"
              subtitle="Analyse your first transaction. It will be scored on the server, saved, and shown here."
              action={analyze}
            />
          ) : (
            <TransactionTable items={recent.data.items} caption="Most recent saved transactions" />
          )}
        </Panel>

        <Panel title="Decision distribution" className="ln-enter lg:col-span-4">
          {summary.status === "loading" ? (
            <SkeletonRows rows={3} />
          ) : summary.status === "error" ? (
            <p className="text-sm text-[var(--muted-text)]">Unavailable.</p>
          ) : (
            <DonutChart
              centerCaption="saved"
              data={[
                { label: "Clear", value: summary.data.byDecision.Clear, color: "var(--success)" },
                { label: "Needs review", value: summary.data.byDecision.Review, color: "var(--warning)" },
                { label: "Block", value: summary.data.byDecision.Block, color: "var(--danger)" },
              ]}
            />
          )}
        </Panel>
      </div>

      <ScopeNote>
        Every figure on this page is calculated by the server from the transactions saved in your account. There are no
        ground-truth fraud labels here, so the dashboard reports rules decisions, not fraud rates or model accuracy.
      </ScopeNote>
    </section>
  );
}

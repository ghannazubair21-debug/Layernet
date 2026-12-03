"use client";

import Link from "next/link";
import { BarChart3, ScanSearch } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { BarBreakdown, DonutChart, TrendChart } from "@/components/charts";
import type { AnalyticsSummary } from "@/lib/client/types";
import { useApi } from "@/lib/client/useApi";

const BAND_COLORS = ["var(--success)", "var(--success)", "var(--success)", "var(--warning)", "var(--danger)"];

export default function AnalyticsPage() {
  const state = useApi<AnalyticsSummary>("/api/analytics");

  return (
    <section className="space-y-5">
      <PageHeader eyebrow="Fraud analysis" title="Analytics" subtitle="Basic analytics over the transactions saved in your account, aggregated on the server." />
      <ScopeNote>
        These summaries describe rules-baseline decisions on your saved records. There are no ground-truth fraud labels, so this
        page does not report fraud rates or model performance. For model metrics, see ML research.
      </ScopeNote>

      {state.status === "loading" ? (
        <Panel>
          <SkeletonRows rows={6} />
        </Panel>
      ) : state.status === "error" ? (
        <Panel>
          <ErrorState message={state.error.message} onRetry={state.retry} />
        </Panel>
      ) : state.data.total === 0 ? (
        <Panel>
          <EmptyState
            icon={BarChart3}
            title="No data to analyse yet"
            subtitle="Analytics appear once you have saved at least one transaction."
            action={
              <Link href="/analysis" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
                <ScanSearch aria-hidden="true" className="size-4" /> Analyze transaction
              </Link>
            }
          />
        </Panel>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-12">
            <Panel
              title="Priority score over time"
              subtitle={`${state.data.trend.length} analyses${state.data.trendLimited ? " (most recent 300)" : ""} · by transaction time`}
              className="ln-enter lg:col-span-8"
            >
              <TrendChart points={state.data.trend} height={250} />
            </Panel>
            <Panel title="Risk distribution" className="ln-enter lg:col-span-4">
              <DonutChart
                data={[
                  { label: "Low", value: state.data.byDecision.Clear, color: "var(--success)" },
                  { label: "Medium", value: state.data.byDecision.Review, color: "var(--warning)" },
                  { label: "High", value: state.data.byDecision.Block, color: "var(--danger)" },
                ]}
              />
            </Panel>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Panel title="Score bands" className="ln-enter">
              <BarBreakdown items={state.data.scoreBands.map((band, index) => ({ ...band, color: BAND_COLORS[index] }))} unit="records" />
            </Panel>
            <Panel title="Transaction type" className="ln-enter">
              <BarBreakdown items={state.data.byType} unit="records" />
            </Panel>
            <Panel title="Channel" className="ln-enter">
              <BarBreakdown items={state.data.byChannel} unit="records" />
            </Panel>
            <Panel title="Currency" className="ln-enter">
              <BarBreakdown items={state.data.byCurrency} unit="records" />
            </Panel>
          </div>
          <Panel title="What the current score uses" className="ln-enter">
            <p className="text-sm text-[var(--muted-text)]">
              Amount (log-scaled, nominal, not currency-converted), transaction type (Refund +10, Withdrawal +15), channel (Web +8,
              Mobile +5, POS −5) and UTC hour (00:00–05:59 +12), capped to 0–100. Location, account history and device are
              recorded and shown as context but do not change the score.
            </p>
          </Panel>
        </>
      )}
    </section>
  );
}

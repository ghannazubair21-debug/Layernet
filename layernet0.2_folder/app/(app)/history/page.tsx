"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { History, ScanSearch, SearchX } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import TransactionTable from "@/components/history/TransactionTable";
import type { TransactionList } from "@/lib/client/types";
import { useApi } from "@/lib/client/useApi";
import type { TransactionDecision } from "@/lib/types";

const LIMIT = 500;
type DecisionFilter = "All" | TransactionDecision;

const controlClass =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20";

export default function HistoryPage() {
  const state = useApi<TransactionList>(`/api/transactions?limit=${LIMIT}`);
  const [query, setQuery] = useState("");
  const [decision, setDecision] = useState<DecisionFilter>("All");

  const filtered = useMemo(() => {
    if (state.status !== "ready") return [];
    const needle = query.trim().toLowerCase();
    return state.data.items.filter(
      (tx) =>
        (decision === "All" || tx.decision === decision) &&
        (!needle || [tx.transactionId, tx.location ?? "", tx.type, tx.channel ?? "", tx.currency].some((value) => value.toLowerCase().includes(needle))),
    );
  }, [state, query, decision]);

  const analyze = (
    <Link href="/analysis" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
      <ScanSearch aria-hidden="true" className="size-4" /> Analyze transaction
    </Link>
  );

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Fraud analysis"
        title="Transaction history"
        subtitle="Every transaction you have saved, newest first, as stored in the database."
        actions={analyze}
      />
      <Panel
        title="Saved transactions"
        subtitle={state.status === "ready" ? `${filtered.length} shown of ${state.data.total} saved` : undefined}
        className="ln-enter"
        bodyClassName="p-0"
        actions={
          state.status === "ready" && state.data.total > 0 ? (
            <div className="flex flex-wrap gap-2">
              <label className="sr-only" htmlFor="history-search">Search transactions</label>
              <input
                id="history-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID, location, type…"
                className={`${controlClass} w-52`}
              />
              <label className="sr-only" htmlFor="history-decision">Filter by decision</label>
              <select id="history-decision" value={decision} onChange={(e) => setDecision(e.target.value as DecisionFilter)} className={controlClass}>
                <option value="All">All decisions</option>
                <option value="Clear">Clear</option>
                <option value="Review">Needs review</option>
                <option value="Block">Block</option>
              </select>
            </div>
          ) : null
        }
      >
        {state.status === "loading" ? (
          <div className="p-4">
            <SkeletonRows rows={5} />
          </div>
        ) : state.status === "error" ? (
          <ErrorState message={state.error.message} onRetry={state.retry} />
        ) : state.data.total === 0 ? (
          <EmptyState icon={History} title="Your history is empty" subtitle="Transactions you analyse are saved here automatically." action={analyze} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={SearchX} title="No matching transactions" subtitle="Change the search text or the decision filter." />
        ) : (
          <TransactionTable items={filtered} caption="Saved transactions" />
        )}
      </Panel>
      {state.status === "ready" && state.data.total > LIMIT ? (
        <p className="text-xs text-[var(--muted-text)]">Showing the {LIMIT} most recent of {state.data.total} saved transactions.</p>
      ) : null}
    </section>
  );
}

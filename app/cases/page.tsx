"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Briefcase, Plus } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import EmptyState from "@/components/EmptyState";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import NewCaseForm from "@/components/cases/NewCaseForm";
import { CaseStatusBadge, DispositionLabel, ErrorNotice, formatCaseTime } from "@/components/cases/CaseUi";
import type { InvestigationCase } from "@/lib/domain/contracts";
import { CASE_STATUS_LABELS, fetchCases, memberName, type CaseStatus } from "@/lib/records/cases";
import { useRecordsMode } from "@/lib/records/RecordsMode";
import { useWorkspaceContext } from "@/lib/records/useWorkspaceContext";
import { useStoredTransactions } from "@/lib/useStoredTransactions";

const FILTERS: Array<{ value: CaseStatus | "all"; label: string }> = [
  { value: "all", label: "All" },
  ...(Object.keys(CASE_STATUS_LABELS) as CaseStatus[]).map((value) => ({ value, label: CASE_STATUS_LABELS[value] })),
];

function CasesPage() {
  const router = useRouter();
  const params = useSearchParams();
  const preselected = params.get("new");
  const { context, error: contextError, can } = useWorkspaceContext();
  const { transactions, isLoading: transactionsLoading } = useStoredTransactions();
  const [filter, setFilter] = useState<CaseStatus | "all">("all");
  // Results are kept with the filter they were loaded for, so a stale list never shows under a new filter.
  const [loaded, setLoaded] = useState<{ filter: CaseStatus | "all"; items: InvestigationCase[] | null; error: string | null } | null>(null);
  const [creating, setCreating] = useState(Boolean(preselected));

  useEffect(() => {
    let active = true;
    fetchCases(filter === "all" ? undefined : filter)
      .then((items) => active && setLoaded({ filter, items, error: null }))
      .catch((reason: unknown) => active && setLoaded({ filter, items: null, error: reason instanceof Error ? reason.message : "Cases could not be loaded." }));
    return () => {
      active = false;
    };
  }, [filter]);

  const current = loaded?.filter === filter ? loaded : null;
  const cases = current?.items ?? null;
  const loadError = current?.error ?? null;

  const sourceIdFor = useMemo(() => {
    const map = new Map(transactions.flatMap((t) => (t.recordId ? [[t.recordId, t.transactionId] as const] : [])));
    return (recordId: string) => map.get(recordId);
  }, [transactions]);

  const canCreate = can("case.create");

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Investigation"
        title="Cases"
        subtitle="Group transactions under investigation, record decisions and keep the full history."
        actions={
          canCreate && !creating ? (
            <button type="button" onClick={() => setCreating(true)} className="layernet-button layernet-button--primary inline-flex items-center gap-1.5 px-4 py-2 text-sm">
              <Plus aria-hidden="true" className="size-4" /> New case
            </button>
          ) : null
        }
      />

      {contextError ? <ErrorNotice>{contextError}</ErrorNotice> : null}

      {creating && canCreate ? (
        <Panel title="New case" subtitle="Link the transactions this case is about. You can add or remove them later." className="ln-enter">
          {transactionsLoading ? (
            <SkeletonRows rows={3} />
          ) : (
            <NewCaseForm
              transactions={transactions}
              initialSelected={preselected ? [preselected] : []}
              onCreated={(detail) => router.push(`/cases/${detail.case.id}`)}
              onCancel={() => {
                setCreating(false);
                if (preselected) router.replace("/cases");
              }}
            />
          )}
        </Panel>
      ) : null}

      <Panel className="ln-enter" bodyClassName="p-3 sm:p-4">
        <div role="group" aria-label="Filter cases by status" className="flex flex-wrap gap-1.5">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === value
                  ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                  : "bg-[var(--surface-strong)] text-[var(--muted-text)] hover:text-[var(--text)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Panel>

      <Panel className="ln-enter" bodyClassName="p-0">
        {loadError ? (
          <div className="p-4"><ErrorNotice>{loadError}</ErrorNotice></div>
        ) : cases === null ? (
          <div className="p-4"><SkeletonRows rows={4} /></div>
        ) : cases.length === 0 ? (
          <EmptyState
            icon={Briefcase}
            title={filter === "all" ? "No cases yet" : `No ${CASE_STATUS_LABELS[filter].toLowerCase()} cases`}
            subtitle={
              filter === "all"
                ? canCreate
                  ? "Open a case to investigate one or more saved transactions."
                  : "Cases opened in this workspace will appear here."
                : "Try another status."
            }
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {cases.map((item) => {
              const first = sourceIdFor(item.transactionIds[0]);
              return (
                <li key={item.id}>
                  <Link
                    href={`/cases/${item.id}`}
                    className="flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-[var(--surface-strong)] sm:flex-row sm:items-center sm:gap-4 sm:px-5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[var(--text)]">{item.title}</p>
                      <p className="mt-0.5 text-xs text-[var(--muted-text)]">
                        <span className="ln-data">{first ?? "Transaction"}</span>
                        {item.transactionIds.length > 1 ? ` and ${item.transactionIds.length - 1} more` : ""}
                        {" · opened "}
                        {formatCaseTime(item.openedAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted-text)]">
                      <span>{memberName(context?.members ?? [], item.assigneeUserId, context?.me.userId)}</span>
                      {item.disposition ? <DispositionLabel disposition={item.disposition} /> : null}
                      <CaseStatusBadge status={item.status} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </section>
  );
}

export default function Page() {
  const mode = useRecordsMode();
  if (mode !== "server") {
    return (
      <section className="space-y-5">
        <PageHeader eyebrow="Investigation" title="Cases" />
        <Panel>
          <EmptyState
            icon={Briefcase}
            title="Cases need a signed-in workspace"
            subtitle="Cases are shared with your team and kept with a full history, so they are only available when you are signed in."
          />
        </Panel>
      </section>
    );
  }
  return (
    <Suspense fallback={<SkeletonRows rows={4} />}>
      <CasesPage />
    </Suspense>
  );
}

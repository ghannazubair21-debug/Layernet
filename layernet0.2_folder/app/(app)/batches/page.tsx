"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, FileUp, KeyRound, Layers, ShieldAlert } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import StatCard from "@/components/StatCard";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import BatchStatusBadge from "@/components/batches/BatchStatusBadge";
import ProgressBar from "@/components/batches/ProgressBar";
import { ApiError, apiRequest } from "@/lib/client/api";
import { BATCH_STATUS_LABEL, SOURCE_LABEL, isActive, shortId, type BatchList, type BatchStatus } from "@/lib/client/batches";
import { formatUtc } from "@/lib/format";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: BatchList };

const control =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20";
const th = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-[var(--muted-text)]";
const td = "px-3 py-3 align-middle text-sm";
const n = (value: number) => value.toLocaleString("en-US");

export default function BatchesPage() {
  const [statusFilter, setStatusFilter] = useState<"" | BatchStatus>("");
  const [state, setState] = useState<State>({ status: "loading" });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<BatchList>(`/api/batches${statusFilter ? `?status=${statusFilter}` : ""}`, { signal: controller.signal })
      .then((data) => setState({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: error instanceof ApiError ? error.message : "Unexpected error." });
      });
    return () => controller.abort();
  }, [statusFilter, tick]);

  // Refresh while any batch is queued or processing.
  const active = state.status === "ready" && state.data.items.some((batch) => isActive(batch.status));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, [active]);

  const items = state.status === "ready" ? state.data.items : [];
  const totals = items.reduce(
    (sum, batch) => ({
      rows: sum.rows + batch.totalRows,
      processed: sum.processed + batch.counts.processed,
      high: sum.high + batch.risk.high,
      problems: sum.problems + batch.counts.invalid + batch.counts.failed,
    }),
    { rows: 0, processed: 0, high: 0, problems: 0 },
  );

  const upload = (
    <Link href="/batches/new" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
      <FileUp aria-hidden="true" className="size-4" /> Upload a file
    </Link>
  );

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Fraud analysis"
        title="Bulk ingestion"
        subtitle="Upload CSV or JSON files, or receive batches from external systems through the API. Every accepted transaction is scored on the server with rules baseline v1.1."
        actions={
          <>
            <Link href="/integrations" className="layernet-button px-4 py-2 text-sm">
              <KeyRound aria-hidden="true" className="size-4" /> API access
            </Link>
            {upload}
          </>
        }
      />

      {state.status === "ready" && items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon={Layers} label="Rows received" value={n(totals.rows)} hint={`${n(items.length)} batch${items.length === 1 ? "" : "es"}${statusFilter ? " (filtered)" : ""}`} />
          <StatCard icon={CheckCircle2} tone="success" label="Saved and scored" value={n(totals.processed)} />
          <StatCard icon={ShieldAlert} tone="high" label="High risk (85–100)" value={n(totals.high)} hint="Block decisions" />
          <StatCard icon={AlertTriangle} tone="warning" label="Rejected or failed" value={n(totals.problems)} />
        </div>
      ) : null}

      <Panel
        title="Batches"
        subtitle="Newest first. Open a batch for its preview, progress, results and row-level reasons."
        bodyClassName="p-0"
        actions={
          <>
            <label htmlFor="batch-status" className="sr-only">Filter by status</label>
            <select id="batch-status" value={statusFilter} onChange={(event) => { setState({ status: "loading" }); setStatusFilter(event.target.value as "" | BatchStatus); }} className={control}>
              <option value="">All statuses</option>
              {(Object.keys(BATCH_STATUS_LABEL) as BatchStatus[]).map((status) => (
                <option key={status} value={status}>{BATCH_STATUS_LABEL[status]}</option>
              ))}
            </select>
          </>
        }
      >
        {state.status === "loading" ? (
          <div className="p-4"><SkeletonRows rows={4} /></div>
        ) : state.status === "error" ? (
          <ErrorState message={state.message} onRetry={() => setTick((value) => value + 1)} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={FileUp}
            title={statusFilter ? "No batches with this status" : "No batches yet"}
            subtitle={statusFilter ? "Choose another status." : "Upload a CSV or JSON file, or connect a system through the API."}
            action={statusFilter ? undefined : upload}
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse">
                <caption className="sr-only">Ingestion batches</caption>
                <thead className="border-b border-[var(--border)]">
                  <tr>
                    <th scope="col" className={th}>Batch</th>
                    <th scope="col" className={th}>Received (UTC)</th>
                    <th scope="col" className={th}>Status</th>
                    <th scope="col" className={`${th} text-right`}>Rows</th>
                    <th scope="col" className={`${th} text-right`}>Saved</th>
                    <th scope="col" className={`${th} text-right`}>Rejected · dup. · failed</th>
                    <th scope="col" className={`${th} text-right`}>High · Med · Low</th>
                    <th scope="col" className={`${th} w-48`}>Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {items.map((batch) => (
                    <tr key={batch.id}>
                      <td className={td}>
                        <Link href={`/batches/${batch.id}`} className="ln-data font-medium text-[var(--primary)] underline-offset-2 hover:underline">{shortId(batch.id)}</Link>
                        <p className="max-w-56 truncate text-xs text-[var(--muted-text)]">
                          {SOURCE_LABEL[batch.source]}
                          {batch.fileName ? ` · ${batch.fileName}` : batch.apiKeyName ? ` · ${batch.apiKeyName}` : ""}
                        </p>
                      </td>
                      <td className={`${td} ln-data whitespace-nowrap`}>{formatUtc(batch.createdAt)}</td>
                      <td className={td}><BatchStatusBadge status={batch.status} /></td>
                      <td className={`${td} ln-data text-right`}>{n(batch.totalRows)}</td>
                      <td className={`${td} ln-data text-right`}>{n(batch.counts.processed)}</td>
                      <td className={`${td} ln-data text-right`}>{n(batch.counts.invalid)} · {n(batch.counts.duplicate)} · {n(batch.counts.failed)}</td>
                      <td className={`${td} ln-data text-right`}>{n(batch.risk.high)} · {n(batch.risk.medium)} · {n(batch.risk.low)}</td>
                      <td className={td}>
                        {batch.status === "awaiting_confirmation" || batch.status === "cancelled" ? (
                          <span className="text-xs text-[var(--muted-text)]">{batch.status === "cancelled" ? "Not processed" : "Waiting for your confirmation"}</span>
                        ) : (
                          <ProgressBar done={batch.doneRows} total={batch.eligibleRows} label="Rows done" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-[var(--border)] lg:hidden" aria-label="Ingestion batches">
              {items.map((batch) => (
                <li key={batch.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/batches/${batch.id}`} className="ln-data font-medium text-[var(--primary)] underline-offset-2 hover:underline">{shortId(batch.id)}</Link>
                    <BatchStatusBadge status={batch.status} />
                  </div>
                  <p className="text-xs text-[var(--muted-text)]">{SOURCE_LABEL[batch.source]} · {formatUtc(batch.createdAt)}</p>
                  <p className="text-sm">
                    {n(batch.totalRows)} rows · {n(batch.counts.processed)} saved · {n(batch.counts.invalid + batch.counts.failed)} rejected/failed · {n(batch.risk.high)} high risk
                  </p>
                  {isActive(batch.status) ? <ProgressBar done={batch.doneRows} total={batch.eligibleRows} label="Rows done" /> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      <ScopeNote>
        Bulk ingestion is operational intake: transactions are validated, saved and scored with the same rules baseline as single entries.
        It is separate from the ML research page, which reports offline model experiments and does not score these records.
      </ScopeNote>
    </section>
  );
}

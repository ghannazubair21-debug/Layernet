"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, CheckCircle2, Copy, Layers, Play, RefreshCw, ShieldAlert, ShieldCheck, ShieldQuestion, XCircle } from "lucide-react";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import StatCard from "@/components/StatCard";
import { Skeleton, SkeletonRows } from "@/components/LoadingSkeleton";
import BatchStatusBadge from "@/components/batches/BatchStatusBadge";
import ProgressBar from "@/components/batches/ProgressBar";
import RowsExplorer from "@/components/batches/RowsExplorer";
import RowsTable from "@/components/batches/RowsTable";
import { EMPTY_FILTERS } from "@/components/batches/RowFilters";
import { ApiError, apiRequest } from "@/lib/client/api";
import { SOURCE_LABEL, isActive, shortId, type BatchDetail, type BatchSummary, type RowPage } from "@/lib/client/batches";
import { formatUtc } from "@/lib/format";

const n = (value: number) => value.toLocaleString("en-US");
const PREVIEW_ROWS = 50;

const EVENT_LABEL: Record<string, string> = {
  "batch.uploaded": "File uploaded and validated",
  "api.batch_submitted": "Submitted through the API",
  "api.idempotent_replay": "API request repeated (same batch returned)",
  "batch.confirmed": "Processing confirmed",
  "batch.cancelled": "Discarded",
  "batch.retry_requested": "Failed rows re-queued",
  "batch.completed": "Processing finished",
};

function Preview({ batch, onChanged }: { batch: BatchSummary; onChanged: (batch: BatchSummary) => void }) {
  const [page, setPage] = useState<RowPage | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "confirm" | "cancel">("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    apiRequest<RowPage>(`/api/batches/${batch.id}/rows?status=pending&sort=row&limit=${PREVIEW_ROWS}`)
      .then(setPage)
      .catch((caught: unknown) => setError(caught instanceof ApiError ? caught.message : "The preview could not be loaded."));
  }, [batch.id]);

  const act = async (action: "confirm" | "cancel") => {
    setBusy(action);
    setError("");
    try {
      const result = await apiRequest<{ batch: BatchSummary }>(`/api/batches/${batch.id}/${action}`, { method: "POST" });
      onChanged(result.batch);
    } catch (caught) {
      setBusy("");
      setError(caught instanceof ApiError ? caught.message : "The request failed. Try again.");
    }
  };

  const accepted = batch.counts.pending;
  return (
    <Panel
      title="Preview · awaiting your confirmation"
      subtitle="Nothing from this file has been saved or scored yet."
      bodyClassName="p-0"
    >
      <div className="grid gap-3 px-4 py-4 sm:grid-cols-3 sm:px-5">
        <div className="rounded-lg bg-[var(--success-tint)] px-4 py-3">
          <p className="layernet-label !text-[var(--success-text)]">Accepted</p>
          <p className="ln-data mt-1 text-2xl font-semibold text-[var(--success-text)]">{n(accepted)}</p>
        </div>
        <div className="rounded-lg bg-[var(--danger-tint)] px-4 py-3">
          <p className="layernet-label !text-[var(--danger-text)]">Rejected</p>
          <p className="ln-data mt-1 text-2xl font-semibold text-[var(--danger-text)]">{n(batch.counts.invalid)}</p>
        </div>
        <div className="rounded-lg bg-[var(--warning-tint)] px-4 py-3">
          <p className="layernet-label !text-[var(--warning-text)]">Duplicates</p>
          <p className="ln-data mt-1 text-2xl font-semibold text-[var(--warning-text)]">{n(batch.counts.duplicate)}</p>
        </div>
      </div>
      {batch.notices.map((notice) => (
        <p key={notice} className="mx-4 mb-3 rounded-lg bg-[var(--warning-tint)] px-4 py-2 text-sm text-[var(--warning-text)] sm:mx-5">{notice}</p>
      ))}
      <div className="flex flex-wrap items-center gap-2 border-y border-[var(--border)] px-4 py-3 sm:px-5">
        <button
          type="button"
          onClick={() => act("confirm")}
          disabled={busy !== "" || accepted === 0}
          className="layernet-button layernet-button--primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Play aria-hidden="true" className="size-4" />
          {busy === "confirm" ? "Starting…" : `Process ${n(accepted)} accepted transaction${accepted === 1 ? "" : "s"}`}
        </button>
        {confirmDiscard ? (
          <>
            <button type="button" onClick={() => act("cancel")} disabled={busy !== ""} className="layernet-button px-4 py-2.5 text-sm text-[var(--danger-text)]">
              <XCircle aria-hidden="true" className="size-4" /> {busy === "cancel" ? "Discarding…" : "Yes, discard this upload"}
            </button>
            <button type="button" onClick={() => setConfirmDiscard(false)} disabled={busy !== ""} className="layernet-button px-4 py-2.5 text-sm">Keep it</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirmDiscard(true)} disabled={busy !== ""} className="layernet-button px-4 py-2.5 text-sm">
            <Ban aria-hidden="true" className="size-4" /> Discard
          </button>
        )}
        {accepted === 0 ? <p className="text-sm text-[var(--muted-text)]">No row was accepted, so there is nothing to process.</p> : null}
      </div>
      {error ? <p role="alert" className="mx-4 my-3 rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)] sm:mx-5">{error}</p> : null}
      {accepted > 0 ? (
        <div>
          <p className="px-4 pt-4 text-sm font-medium sm:px-5">
            Accepted rows {page && page.total > PREVIEW_ROWS ? `(first ${PREVIEW_ROWS} of ${n(page.total)})` : ""}
          </p>
          {page ? <RowsTable rows={page.items} mode="preview" caption="Accepted rows (preview)" /> : <div className="p-4"><SkeletonRows rows={3} /></div>}
        </div>
      ) : null}
    </Panel>
  );
}

export default function BatchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [detail, setDetail] = useState<BatchDetail | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState("");
  const [copied, setCopied] = useState(false);

  const [reloadKey, setReloadKey] = useState(0);
  const load = () => setReloadKey((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<BatchDetail>(`/api/batches/${id}`, { signal: controller.signal })
      .then((data) => {
        setDetail(data);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setError(caught instanceof ApiError ? { status: caught.status, message: caught.message } : { status: 0, message: "Unexpected error." });
      });
    return () => controller.abort();
  }, [id, reloadKey]);

  const batch = detail?.batch;
  const active = batch ? isActive(batch.status) : false;
  // Poll while processing; results below refresh with it.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setReloadKey((value) => value + 1);
      setRefreshKey((value) => value + 1);
    }, 1500);
    return () => clearInterval(timer);
  }, [active]);

  const retry = async () => {
    setRetrying(true);
    setActionError("");
    try {
      await apiRequest(`/api/batches/${id}/retry`, { method: "POST" });
      load();
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : "The retry could not be started.");
    } finally {
      setRetrying(false);
    }
  };

  const back = (
    <Link href="/batches" className="layernet-button px-4 py-2 text-sm">
      <ArrowLeft aria-hidden="true" className="size-4" /> All batches
    </Link>
  );

  if (error && !detail) {
    return (
      <section className="space-y-5">
        <PageHeader eyebrow="Bulk ingestion" title={error.status === 404 ? "Batch not found" : "Batch unavailable"} actions={back} />
        <Panel>
          <ErrorState title={error.status === 404 ? "Batch not found" : "Could not load the batch"} message={error.status === 404 ? "It does not exist or belongs to another account." : error.message} onRetry={error.status === 404 ? undefined : load} />
        </Panel>
      </section>
    );
  }
  if (!batch) {
    return (
      <section className="space-y-5">
        <Skeleton className="h-10 w-64" />
        <SkeletonRows rows={6} />
      </section>
    );
  }

  const finished = ["completed", "partially_failed", "failed"].includes(batch.status);
  const problems = batch.counts.invalid + batch.counts.duplicate + batch.counts.failed;
  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(batch.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow={`Bulk ingestion · ${SOURCE_LABEL[batch.source]}`}
        title={`Batch ${shortId(batch.id)}`}
        subtitle={`${batch.fileName ?? batch.apiKeyName ?? "API submission"} · received ${formatUtc(batch.createdAt)} · ${n(batch.totalRows)} row${batch.totalRows === 1 ? "" : "s"}`}
        actions={back}
      />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <BatchStatusBadge status={batch.status} />
        <span className="text-[var(--muted-text)]">Batch ID</span>
        <code className="ln-data break-all text-xs">{batch.id}</code>
        <button type="button" onClick={copyId} className="layernet-button px-2.5 py-1 text-xs">
          <Copy aria-hidden="true" className="size-3.5" /> {copied ? "Copied" : "Copy"}
        </button>
        <span aria-live="polite" className="sr-only">{copied ? "Batch ID copied" : ""}</span>
      </div>

      {batch.status === "awaiting_confirmation" ? (
        <Preview batch={batch} onChanged={load} />
      ) : null}

      {batch.status === "cancelled" ? (
        <ScopeNote>This upload was discarded before processing. None of its rows were saved or scored.</ScopeNote>
      ) : null}

      {active || finished ? (
        <Panel title={active ? "Processing" : "Outcome"}>
          <ProgressBar done={batch.doneRows} total={batch.eligibleRows} label={active ? "Accepted rows processed" : "Accepted rows done"} />
          {active && batch.stalled ? (
            <p className="mt-3 text-sm text-[var(--muted-text)]">Waiting for the next processing run to pick this batch up…</p>
          ) : null}
          {batch.failureReason ? <p className="mt-3 rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">{batch.failureReason}</p> : null}
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard icon={CheckCircle2} tone="success" label="Saved and scored" value={n(batch.counts.processed)} hint={`of ${n(batch.eligibleRows)} accepted`} />
            <StatCard icon={ShieldAlert} tone="high" label="High risk" value={n(batch.risk.high)} hint="Score 85–100 · Block" />
            <StatCard icon={ShieldQuestion} tone="warning" label="Medium risk" value={n(batch.risk.medium)} hint="Score 60–84 · Needs review" />
            <StatCard icon={ShieldCheck} tone="neutral" label="Low risk" value={n(batch.risk.low)} hint="Score 0–59 · Clear" />
          </div>
          <dl className="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div className="flex justify-between gap-2"><dt className="text-[var(--muted-text)]">Rejected at validation</dt><dd className="ln-data">{n(batch.counts.invalid)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-[var(--muted-text)]">Duplicates</dt><dd className="ln-data">{n(batch.counts.duplicate)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-[var(--muted-text)]">Failed while processing</dt><dd className="ln-data">{n(batch.counts.failed)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-[var(--muted-text)]">Still pending</dt><dd className="ln-data">{n(batch.counts.pending)}</dd></div>
          </dl>
          {finished && batch.counts.failed > 0 ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={retry} disabled={retrying} className="layernet-button layernet-button--primary px-4 py-2 text-sm disabled:opacity-60">
                <RefreshCw aria-hidden="true" className="size-4" /> {retrying ? "Re-queuing…" : `Retry ${n(batch.counts.failed)} failed row${batch.counts.failed === 1 ? "" : "s"}`}
              </button>
              {actionError ? <p role="alert" className="text-sm text-[var(--danger-text)]">{actionError}</p> : null}
            </div>
          ) : null}
        </Panel>
      ) : null}

      {(active || finished) && batch.counts.processed + batch.counts.pending > 0 ? (
        <Panel title="Results · highest scores first" subtitle="Each score is calculated by LayerNet's rules baseline v1.1 on the server. Open a transaction for its explanation." bodyClassName="p-0">
          <RowsExplorer
            endpoint={`/api/batches/${batch.id}/rows`}
            initialFilters={{ ...EMPTY_FILTERS, status: "processed" }}
            showBatchFilter={false}
            caption="Batch results"
            refreshKey={refreshKey}
            idPrefix="batch-results"
            emptyTitle={active ? "No results yet" : "No matching rows"}
            emptySubtitle={active ? "Results appear here as rows are processed." : "Change or reset the filters."}
          />
        </Panel>
      ) : null}

      {problems > 0 && batch.status !== "awaiting_confirmation" ? (
        <Panel title="Rejected, duplicate and failed rows" subtitle="Each row's reason. Submitted values of rejected rows are not stored." bodyClassName="p-0">
          <RowsExplorer
            endpoint={`/api/batches/${batch.id}/rows`}
            initialFilters={EMPTY_FILTERS}
            defaultStatus="invalid,duplicate,failed"
            showBatchFilter={false}
            sort="row"
            mode="problems"
            caption="Rows with problems"
            refreshKey={refreshKey}
            idPrefix="batch-problems"
          />
        </Panel>
      ) : null}

      {batch.status === "awaiting_confirmation" && problems > 0 ? (
        <Panel title="Rows that will not be processed" subtitle="Correct these rows in your file and upload them again as a new batch." bodyClassName="p-0">
          <RowsExplorer
            endpoint={`/api/batches/${batch.id}/rows`}
            initialFilters={EMPTY_FILTERS}
            defaultStatus="invalid,duplicate"
            showBatchFilter={false}
            sort="row"
            mode="problems"
            caption="Rejected and duplicate rows"
            idPrefix="preview-problems"
          />
        </Panel>
      ) : null}

      {detail.events.length > 0 ? (
        <Panel title="Activity" subtitle="From the append-only audit trail.">
          <ol className="space-y-2 text-sm">
            {detail.events.map((event, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-x-3">
                <span className="ln-data text-xs text-[var(--muted-text)]">{formatUtc(event.occurredAt)}</span>
                <span>{EVENT_LABEL[event.action] ?? event.action}</span>
                {event.action === "batch.completed" && typeof event.details.status === "string" ? (
                  <span className="text-xs text-[var(--muted-text)]">({String(event.details.status).replace("_", " ")})</span>
                ) : null}
              </li>
            ))}
          </ol>
        </Panel>
      ) : null}

      <p className="flex items-center gap-2 text-xs text-[var(--muted-text)]">
        <Layers aria-hidden="true" className="size-3.5" />
        Rows of the same account are processed in event-time order. Behavioural context on each transaction uses only earlier events that were already recorded when it was scored.
      </p>
    </section>
  );
}

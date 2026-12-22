"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ListChecks } from "lucide-react";
import AssessmentDetails, { mainReason } from "@/components/AssessmentDetails";
import EmptyState from "@/components/EmptyState";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import { MAX_CASE_TITLE } from "@/components/cases/NewCaseForm";
import { ErrorNotice, FormField, describedBy, inputClass } from "@/components/cases/CaseUi";
import { formatScore } from "@/lib/assessmentView";
import { formatAmount } from "@/lib/currency";
import { openCase } from "@/lib/records/cases";
import { useRecordsMode } from "@/lib/records/RecordsMode";
import { fetchReviewQueue, type ReviewQueueView } from "@/lib/records/reviewQueue";
import { useWorkspaceContext } from "@/lib/records/useWorkspaceContext";
import { TRANSACTIONS_UPDATED_EVENT } from "@/lib/transactionStorage";
import { DECISION_LABELS } from "@/lib/transactionStatus";
import type { Transaction } from "@/lib/types";

const keyOf = (item: Transaction) => item.recordId ?? item.transactionId;

function QueueItem({ item, selected, onToggle }: { item: Transaction; selected: boolean; onToggle: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  const detailsId = `queue-details-${keyOf(item)}`;
  const block = item.status === "Flagged";
  return (
    <li className="px-4 py-3.5 sm:px-5">
      <div className="flex items-start gap-3">
        {onToggle ? (
          <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${item.transactionId}`} className="mt-1 size-4 accent-[var(--primary)]" />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="ln-data text-sm font-semibold break-all text-[var(--text)]">{item.transactionId}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${block ? "bg-[var(--danger-tint)] text-[var(--danger-text)]" : "bg-[var(--warning-tint)] text-[var(--warning-text)]"}`}>
              {DECISION_LABELS[item.status]}
            </span>
            <span className="ln-data text-sm text-[var(--text)]">{formatScore(item.assessment)}</span>
          </div>
          <p className="mt-1 text-sm text-[var(--text)]">
            {mainReason(item.assessment) ?? (item.assessment?.assessorKind === "rules" ? "Older rules score; no reasons were recorded" : "No single reason stands out")}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted-text)]">
            {formatAmount(item.amount, item.currency)} · {item.type}{item.channel ? ` · ${item.channel}` : ""} · {new Date(item.timestamp).toLocaleString()}
          </p>
          <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)} className="mt-1.5 text-xs font-semibold text-[var(--primary)] underline">
            {open ? "Hide details" : "Why this score"}<span className="sr-only"> for {item.transactionId}</span>
          </button>
          <div id={detailsId} hidden={!open} className="mt-3">
            {open && item.assessment ? <AssessmentDetails assessment={item.assessment} currency={item.currency} compact /> : null}
          </div>
        </div>
      </div>
    </li>
  );
}

export default function Page() {
  const router = useRouter();
  const mode = useRecordsMode();
  const { can, error: contextError } = useWorkspaceContext();
  const [queue, setQueue] = useState<ReviewQueueView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(
    (isActive: () => boolean) =>
      fetchReviewQueue(mode)
        .then((next) => {
          if (!isActive()) return;
          setQueue(next);
          setLoadError(null);
          // Never keep a hidden selection of something that has left the queue.
          setSelected((current) => new Set(next.items.map(keyOf).filter((key) => current.has(key))));
        })
        .catch((reason: unknown) => {
          if (isActive()) setLoadError(reason instanceof Error ? reason.message : "The review queue could not be loaded.");
        }),
    [mode],
  );

  useEffect(() => {
    let active = true;
    const refresh = () => void load(() => active);
    refresh();
    window.addEventListener(TRANSACTIONS_UPDATED_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(TRANSACTIONS_UPDATED_EVENT, refresh);
    };
  }, [load]);

  const canOpenCase = mode === "server" && can("case.create");
  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const trimmed = title.trim();
    const problem = !trimmed ? "Enter a title for the case." : trimmed.length > MAX_CASE_TITLE ? `Keep the title to ${MAX_CASE_TITLE} characters or fewer.` : undefined;
    setTitleError(problem);
    setSubmitError(null);
    if (problem) {
      document.getElementById("queue-case-title")?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const transactionIds = (queue?.items ?? []).map(keyOf).filter((key) => selected.has(key));
      const detail = await openCase({ title: trimmed, transactionIds });
      router.push(`/cases/${detail.case.id}`);
    } catch (reason) {
      setSubmitError(reason instanceof Error ? reason.message : "The case could not be opened. Nothing was saved.");
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Investigation"
        title="Review queue"
        subtitle="Transactions the risk model marked Block or Review that nobody has put in a case yet. The riskiest come first."
      />
      {contextError ? <ErrorNotice>{contextError}</ErrorNotice> : null}

      {canOpenCase && selected.size > 0 ? (
        <Panel title={`Open a case for ${selected.size} selected`} className="ln-enter">
          <form noValidate onSubmit={submit} aria-label="Open a case from the queue" className="space-y-4">
            <FormField id="queue-case-title" label="Case title" required hint="What is being investigated, for example the account or pattern." error={titleError}>
              <input
                id="queue-case-title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setTitleError(undefined);
                }}
                aria-required="true"
                aria-invalid={Boolean(titleError)}
                aria-describedby={describedBy("queue-case-title", { hint: true, error: titleError })}
                className={inputClass}
              />
            </FormField>
            {submitError ? <ErrorNotice>{submitError}</ErrorNotice> : null}
            <button type="submit" disabled={submitting} className="layernet-button layernet-button--primary px-4 py-2 text-sm">
              {submitting ? "Opening…" : "Open case"}
            </button>
          </form>
        </Panel>
      ) : null}

      <Panel
        title={queue ? `${queue.total} waiting` : "Waiting"}
        subtitle={canOpenCase ? "Select one or more, then open a case. That takes them out of this list." : undefined}
        className="ln-enter"
        bodyClassName="p-0"
      >
        {loadError ? (
          <div className="p-4"><ErrorNotice>{loadError}</ErrorNotice></div>
        ) : queue === null ? (
          <div className="p-4"><SkeletonRows rows={4} /></div>
        ) : queue.items.length === 0 ? (
          <EmptyState icon={ListChecks} title="Nothing is waiting" subtitle="New Block and Review decisions will appear here. Transactions without a risk score are in History." />
        ) : (
          <>
            {queue.total > queue.items.length ? (
              <p role="note" className="border-b border-[var(--border)] px-4 py-2.5 text-xs text-[var(--muted-text)] sm:px-5">Showing the first {queue.items.length} of {queue.total}.</p>
            ) : null}
            <ul aria-label="Transactions waiting for review" className="divide-y divide-[var(--border)]">
              {queue.items.map((item) => (
                <QueueItem key={keyOf(item)} item={item} selected={selected.has(keyOf(item))} onToggle={canOpenCase ? () => toggle(keyOf(item)) : null} />
              ))}
            </ul>
          </>
        )}
      </Panel>
      {mode === "local" ? <p className="text-xs text-[var(--muted-text)]">Opening a case needs a signed-in workspace.</p> : null}
    </section>
  );
}

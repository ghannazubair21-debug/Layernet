"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Briefcase } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import CaseAssistant from "@/components/cases/CaseAssistant";
import Panel from "@/components/Panel";
import EmptyState from "@/components/EmptyState";
import RiskBadge from "@/components/RiskBadge";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import {
  CaseStatusBadge,
  DispositionLabel,
  ErrorNotice,
  FormField,
  describedBy,
  formatCaseTime,
  inputClass,
} from "@/components/cases/CaseUi";
import type { CaseEvent } from "@/lib/domain/contracts";
import { formatAmount } from "@/lib/currency";
import {
  CASE_STATUS_LABELS,
  DISPOSITION_LABELS,
  STATUS_MOVES,
  changeCase,
  fetchCase,
  memberName,
  type CaseChange,
  type CaseDetail,
  type CaseDisposition,
  type WorkspaceContext,
} from "@/lib/records/cases";
import { RecordsApiError } from "@/lib/records/serverRecords";
import { useRecordsMode } from "@/lib/records/RecordsMode";
import { useWorkspaceContext } from "@/lib/records/useWorkspaceContext";
import { useStoredTransactions } from "@/lib/useStoredTransactions";
import { DECISION_LABELS } from "@/lib/transactionStatus";
import { formatScore } from "@/lib/assessmentView";
import type { Transaction } from "@/lib/types";

const MAX_TEXT = 4_000;
const MAX_REASON = 500;

type Apply = (change: CaseChange) => Promise<boolean>;

function describeEvent(event: CaseEvent, name: (userId: string | null) => string, transaction: (recordId: string) => string): string {
  switch (event.type) {
    case "case_opened": return `opened the case “${event.title}”`;
    case "comment_added": return "commented";
    case "assignee_changed":
      if (event.assigneeUserId === null) return "removed the assignee";
      return event.assigneeUserId === event.actorUserId ? "took the case" : `assigned the case to ${name(event.assigneeUserId)}`;
    case "status_changed":
      return event.from === "closed"
        ? `reopened the case (${CASE_STATUS_LABELS[event.to]})`
        : `moved the case from ${CASE_STATUS_LABELS[event.from]} to ${CASE_STATUS_LABELS[event.to]}`;
    case "transaction_linked": return `linked ${transaction(event.transactionId)}`;
    case "transaction_unlinked": return `removed ${transaction(event.transactionId)}`;
    case "case_closed": return `closed the case as ${DISPOSITION_LABELS[event.disposition]}`;
    case "ai_assist_used":
      return `asked the AI assistant (${event.provider} ${event.modelId}), sharing ${event.sharedTransactionIds.map(transaction).join(", ") || "no transactions"}`;
  }
}

function eventText(event: CaseEvent): string | null {
  if (event.type === "comment_added") return event.body;
  if (event.type === "case_closed") return event.rationale;
  if (event.type === "transaction_unlinked") return `Reason: ${event.reason}`;
  return null;
}

function Timeline({ events, name, transaction }: { events: CaseEvent[]; name: (userId: string | null) => string; transaction: (recordId: string) => string }) {
  return (
    <ol className="space-y-4">
      {events.map((event) => {
        const text = eventText(event);
        return (
          <li key={event.id} className="relative border-l-2 border-[var(--border)] pl-4">
            <p className="text-sm text-[var(--text)]">
              <span className="font-semibold">{name(event.actorUserId)}</span> {describeEvent(event, name, transaction)}
            </p>
            <p className="mt-0.5 text-xs text-[var(--muted-text)]">
              <time dateTime={event.occurredAt}>{formatCaseTime(event.occurredAt)}</time>
            </p>
            {text ? <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-[var(--surface-strong)] px-3 py-2 text-sm text-[var(--text)]">{text}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}

function CommentForm({ apply, busy }: { apply: Apply; busy: boolean }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string>();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = body.trim();
    const problem = !trimmed ? "Write a comment before posting." : trimmed.length > MAX_TEXT ? `Keep comments to ${MAX_TEXT} characters or fewer.` : undefined;
    setError(problem);
    if (problem) return;
    if (await apply({ kind: "comment", body: trimmed })) setBody("");
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-3" aria-label="Add a comment">
      <FormField id="case-comment" label="Comment" required error={error}>
        <textarea
          id="case-comment"
          rows={3}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            if (error) setError(undefined);
          }}
          aria-required="true"
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy("case-comment", { error })}
          className={inputClass}
        />
      </FormField>
      <button type="submit" disabled={busy} className="layernet-button px-4 py-2 text-sm">Post comment</button>
    </form>
  );
}

function CloseForm({ apply, busy }: { apply: Apply; busy: boolean }) {
  const [disposition, setDisposition] = useState<CaseDisposition | "">("");
  const [rationale, setRationale] = useState("");
  const [errors, setErrors] = useState<{ disposition?: string; rationale?: string }>({});
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = rationale.trim();
    const found = {
      disposition: disposition ? undefined : "Choose a conclusion.",
      rationale: !trimmed ? "Explain the conclusion. It is kept in the case history." : trimmed.length > MAX_TEXT ? `Keep it to ${MAX_TEXT} characters or fewer.` : undefined,
    };
    setErrors(found);
    if (found.disposition || found.rationale || !disposition) return;
    await apply({ kind: "close", disposition, rationale: trimmed });
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-3" aria-label="Close the case">
      <FormField id="case-disposition" label="Conclusion" required error={errors.disposition} hint="Your judgement as the investigator, not a model output.">
        <select
          id="case-disposition"
          value={disposition}
          onChange={(e) => {
            setDisposition(e.target.value as CaseDisposition | "");
            setErrors((current) => ({ ...current, disposition: undefined }));
          }}
          aria-required="true"
          aria-invalid={Boolean(errors.disposition)}
          aria-describedby={describedBy("case-disposition", { hint: true, error: errors.disposition })}
          className={inputClass}
        >
          <option value="">Choose…</option>
          {(Object.keys(DISPOSITION_LABELS) as CaseDisposition[]).map((value) => (
            <option key={value} value={value}>{DISPOSITION_LABELS[value]}</option>
          ))}
        </select>
      </FormField>
      <FormField id="case-rationale" label="Rationale" required error={errors.rationale}>
        <textarea
          id="case-rationale"
          rows={3}
          value={rationale}
          onChange={(e) => {
            setRationale(e.target.value);
            setErrors((current) => ({ ...current, rationale: undefined }));
          }}
          aria-required="true"
          aria-invalid={Boolean(errors.rationale)}
          aria-describedby={describedBy("case-rationale", { error: errors.rationale })}
          className={inputClass}
        />
      </FormField>
      <button type="submit" disabled={busy} className="layernet-button layernet-button--primary px-4 py-2 text-sm">Close case</button>
    </form>
  );
}

function AssignControl({ detail, context, apply, busy }: { detail: CaseDetail; context: WorkspaceContext; apply: Apply; busy: boolean }) {
  const current = detail.case.assigneeUserId ?? "";
  // The parent remounts this control (key) when the saved assignee changes, which resets the choice.
  const [choice, setChoice] = useState(current);
  const options = context.members.filter((member) => !member.disabled || member.userId === current);
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-2"
      aria-label="Assign the case"
      onSubmit={(event) => {
        event.preventDefault();
        if (choice !== current) void apply({ kind: "assign", assigneeUserId: choice || null });
      }}
    >
      <div className="min-w-48 flex-1">
        <FormField id="case-assignee" label="Assignee">
          <select id="case-assignee" value={choice} onChange={(e) => setChoice(e.target.value)} className={inputClass}>
            <option value="">Unassigned</option>
            {options.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.userId === context.me.userId ? `${member.displayName} (you)` : member.displayName} · {member.role}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <button type="submit" disabled={busy || choice === current} className="layernet-button px-4 py-2 text-sm">Save assignee</button>
    </form>
  );
}

function LinkedTransactions({
  detail,
  lookup,
  available,
  canEdit,
  apply,
  busy,
}: {
  detail: CaseDetail;
  lookup: (recordId: string) => Transaction | undefined;
  available: Transaction[];
  canEdit: boolean;
  apply: Apply;
  busy: boolean;
}) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [adding, setAdding] = useState("");
  const ids = detail.case.transactionIds;

  const confirmRemove = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = reason.trim();
    const problem = !trimmed ? "Give a reason. It is kept in the case history." : trimmed.length > MAX_REASON ? `Keep it to ${MAX_REASON} characters or fewer.` : undefined;
    setReasonError(problem);
    if (problem || !removing) return;
    if (await apply({ kind: "unlink", transactionId: removing, reason: trimmed })) {
      setRemoving(null);
      setReason("");
    }
  };

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
        {ids.map((recordId) => {
          const t = lookup(recordId);
          return (
            <li key={recordId} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <span className="ln-data min-w-0 flex-1 truncate text-sm text-[var(--text)]">{t?.transactionId ?? `Record ${recordId.slice(0, 8)}…`}</span>
                {t ? (
                  <>
                    <span className="ln-data text-xs text-[var(--muted-text)]">{formatAmount(t.amount, t.currency)}</span>
                    <span className="ln-data text-xs text-[var(--muted-text)]">{t.assessment ? `${t.assessment.assessorKind === "model" ? "model" : "rules (hist.)"} ${formatScore(t.assessment)}` : "not scored"} · {DECISION_LABELS[t.status]}</span>
                    <RiskBadge risk={t.risk} />
                  </>
                ) : (
                  <span className="text-xs text-[var(--muted-text)]">Not in the latest 500 records</span>
                )}
                {canEdit && ids.length > 1 && removing !== recordId ? (
                  <button type="button" onClick={() => { setRemoving(recordId); setReason(""); setReasonError(undefined); }} className="text-xs font-medium text-[var(--danger)] hover:underline">
                    Remove
                  </button>
                ) : null}
              </div>
              {removing === recordId ? (
                <form noValidate onSubmit={confirmRemove} className="mt-3 space-y-2" aria-label={`Remove ${t?.transactionId ?? "transaction"} from the case`}>
                  <FormField id="case-unlink-reason" label="Reason for removing" required error={reasonError}>
                    <input
                      id="case-unlink-reason"
                      value={reason}
                      onChange={(e) => { setReason(e.target.value); if (reasonError) setReasonError(undefined); }}
                      aria-required="true"
                      aria-invalid={Boolean(reasonError)}
                      aria-describedby={describedBy("case-unlink-reason", { error: reasonError })}
                      className={inputClass}
                    />
                  </FormField>
                  <div className="flex gap-2">
                    <button type="submit" disabled={busy} className="layernet-button px-3 py-1.5 text-xs">Remove from case</button>
                    <button type="button" onClick={() => setRemoving(null)} className="layernet-button px-3 py-1.5 text-xs">Cancel</button>
                  </div>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canEdit && available.length > 0 ? (
        <form
          noValidate
          className="flex flex-wrap items-end gap-2"
          aria-label="Link another transaction"
          onSubmit={async (event) => {
            event.preventDefault();
            if (adding && (await apply({ kind: "link", transactionId: adding }))) setAdding("");
          }}
        >
          <div className="min-w-48 flex-1">
            <FormField id="case-link" label="Link another transaction">
              <select id="case-link" value={adding} onChange={(e) => setAdding(e.target.value)} className={inputClass}>
                <option value="">Choose a saved transaction…</option>
                {available.map((t) => (
                  <option key={t.recordId} value={t.recordId}>{t.transactionId} · {t.risk ?? "not scored"}</option>
                ))}
              </select>
            </FormField>
          </div>
          <button type="submit" disabled={busy || !adding} className="layernet-button px-4 py-2 text-sm">Link</button>
        </form>
      ) : null}
    </div>
  );
}

function CaseView({ caseId }: { caseId: string }) {
  const { context, error: contextError, can } = useWorkspaceContext();
  const { transactions } = useStoredTransactions();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loadError, setLoadError] = useState<{ status?: number; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchCase(caseId)
      .then((value) => active && setDetail(value))
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError({ status: error instanceof RecordsApiError ? error.status : undefined, message: error instanceof Error ? error.message : "The case could not be loaded." });
      });
    return () => {
      active = false;
    };
  }, [caseId]);

  /** Re-reads the case (after assistant use, which the server records in the history). A failed refresh keeps what is shown. */
  const reload = useCallback(() => {
    fetchCase(caseId).then(setDetail).catch(() => undefined);
  }, [caseId]);

  const byRecordId = useMemo(() => new Map(transactions.flatMap((t) => (t.recordId ? [[t.recordId, t] as const] : []))), [transactions]);
  const name = useCallback((userId: string | null) => memberName(context?.members ?? [], userId, context?.me.userId), [context]);
  const transactionLabel = useCallback((recordId: string) => byRecordId.get(recordId)?.transactionId ?? `record ${recordId.slice(0, 8)}…`, [byRecordId]);

  const apply: Apply = async (change) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      setDetail(await changeCase(caseId, change));
      setNotice("Saved to the case history.");
      return true;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The change could not be saved. Nothing was changed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <Panel>
        <EmptyState
          icon={Briefcase}
          title={loadError.status === 404 ? "Case not found" : "The case could not be loaded"}
          subtitle={loadError.status === 404 ? "It does not exist in this workspace." : loadError.message}
          action={<Link href="/cases" className="layernet-button px-4 py-2 text-sm">Back to cases</Link>}
        />
      </Panel>
    );
  }
  if (!detail) return <Panel><SkeletonRows rows={5} /></Panel>;

  const item = detail.case;
  const closed = item.status === "closed";
  const linked = new Set(item.transactionIds);
  const available = transactions.filter((t) => t.recordId && !linked.has(t.recordId));
  const moves = STATUS_MOVES[item.status];
  const canMove = closed ? can("case.close") : can("case.comment");

  return (
    <>
      <PageHeader
        eyebrow="Case"
        title={item.title}
        subtitle={`Opened by ${name(item.openedBy)} · ${formatCaseTime(item.openedAt)}`}
        actions={
          <div className="flex items-center gap-3">
            {item.disposition ? <DispositionLabel disposition={item.disposition} /> : null}
            <CaseStatusBadge status={item.status} />
          </div>
        }
      />

      {contextError ? <ErrorNotice>{contextError}</ErrorNotice> : null}
      {actionError ? <ErrorNotice>{actionError}</ErrorNotice> : null}
      <p role="status" aria-live="polite" className={busy ? "text-sm text-[var(--muted-text)]" : "sr-only"}>
        {busy ? "Saving…" : notice ?? ""}
      </p>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-5">
          <Panel title={`Transactions (${item.transactionIds.length})`} subtitle="Model scores (0–1) and historical rules scores (0–100) are not fraud probabilities.">
            <LinkedTransactions
              detail={detail}
              lookup={(recordId) => byRecordId.get(recordId)}
              available={available}
              canEdit={!closed && can("case.create")}
              apply={apply}
              busy={busy}
            />
          </Panel>

          {can("ai.assist") ? (
            <Panel title="AI assistant" subtitle="Optional help from Google Gemini. Suggestions, not evidence.">
              <CaseAssistant
                caseId={item.id}
                linked={item.transactionIds.map((recordId) => ({ recordId, transaction: byRecordId.get(recordId) }))}
                onUsed={reload}
              />
            </Panel>
          ) : null}

          <Panel title="History" subtitle="Every change is recorded and cannot be edited.">
            <Timeline events={detail.events} name={name} transaction={transactionLabel} />
            {can("case.comment") ? <div className="mt-6 border-t border-[var(--border)] pt-5"><CommentForm apply={apply} busy={busy} /></div> : null}
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title="Status">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4"><dt className="text-[var(--muted-text)]">Status</dt><dd><CaseStatusBadge status={item.status} /></dd></div>
              <div className="flex justify-between gap-4"><dt className="text-[var(--muted-text)]">Assignee</dt><dd className="text-[var(--text)]">{name(item.assigneeUserId)}</dd></div>
              {item.closedAt ? <div className="flex justify-between gap-4"><dt className="text-[var(--muted-text)]">Closed</dt><dd className="text-[var(--text)]">{formatCaseTime(item.closedAt)}</dd></div> : null}
            </dl>
            {canMove && moves.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {moves.map((to) => (
                  <button key={to} type="button" disabled={busy} onClick={() => void apply({ kind: "status", to })} className="layernet-button px-3 py-1.5 text-xs">
                    {closed ? `Reopen (${CASE_STATUS_LABELS[to]})` : `Move to ${CASE_STATUS_LABELS[to]}`}
                  </button>
                ))}
              </div>
            ) : null}
          </Panel>

          {!closed && can("case.assign") && context ? (
            <Panel title="Assignment"><AssignControl key={item.assigneeUserId ?? "none"} detail={detail} context={context} apply={apply} busy={busy} /></Panel>
          ) : null}

          {!closed && can("case.close") ? (
            <Panel title="Close case" subtitle="Record your conclusion. A lead can reopen it later; the history keeps both.">
              <CloseForm apply={apply} busy={busy} />
            </Panel>
          ) : null}

          {context && !can("case.comment") ? (
            <p className="text-xs text-[var(--muted-text)]">Your role ({context.me.role}) can read cases but not change them.</p>
          ) : null}
        </div>
      </div>
    </>
  );
}

export default function Page() {
  const mode = useRecordsMode();
  const { id } = useParams<{ id: string }>();
  return (
    <section className="space-y-5">
      <Link href="/cases" className="inline-flex items-center gap-1.5 text-sm text-[var(--muted-text)] hover:text-[var(--text)]">
        <ArrowLeft aria-hidden="true" className="size-4" /> All cases
      </Link>
      {mode === "server" ? (
        <CaseView key={id} caseId={id} />
      ) : (
        <Panel>
          <EmptyState icon={Briefcase} title="Cases need a signed-in workspace" subtitle="Sign in to see and work on cases." />
        </Panel>
      )}
    </section>
  );
}

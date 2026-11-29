"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import RiskBadge from "@/components/RiskBadge";
import { ErrorNotice, FormField, describedBy, inputClass } from "@/components/cases/CaseUi";
import { formatAmount } from "@/lib/currency";
import { openCase, type CaseDetail } from "@/lib/records/cases";
import type { Transaction } from "@/lib/types";

export const MAX_CASE_TITLE = 200;
const MAX_CASE_TRANSACTIONS = 500;

interface Errors {
  title?: string;
  transactions?: string;
}

/** Opens a case over one or more saved workspace transactions. */
export default function NewCaseForm({
  transactions,
  initialSelected = [],
  onCreated,
  onCancel,
}: {
  transactions: readonly Transaction[];
  initialSelected?: readonly string[];
  onCreated: (detail: CaseDetail) => void;
  onCancel: () => void;
}) {
  const linkable = useMemo(() => transactions.filter((t): t is Transaction & { recordId: string } => Boolean(t.recordId)), [transactions]);
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialSelected.filter((id) => linkable.some((t) => t.recordId === id))),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return linkable.filter((t) => !search || t.transactionId.toLowerCase().includes(search) || t.location?.toLowerCase().includes(search));
  }, [linkable, query]);

  const toggle = (recordId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
    setErrors((current) => ({ ...current, transactions: undefined }));
  };

  const validate = (): Errors => {
    const found: Errors = {};
    const trimmed = title.trim();
    if (!trimmed) found.title = "Enter a title for the case.";
    else if (trimmed.length > MAX_CASE_TITLE) found.title = `Keep the title to ${MAX_CASE_TITLE} characters or fewer.`;
    if (selected.size === 0) found.transactions = "Select at least one transaction.";
    else if (selected.size > MAX_CASE_TRANSACTIONS) found.transactions = `A case can hold at most ${MAX_CASE_TRANSACTIONS} transactions.`;
    return found;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    setSubmitError(null);
    if (found.title || found.transactions) {
      document.getElementById(found.title ? "case-title" : "case-tx-search")?.focus();
      return;
    }
    setSubmitting(true);
    try {
      // Keep the order the transactions appear in the workspace list.
      const transactionIds = linkable.filter((t) => selected.has(t.recordId)).map((t) => t.recordId);
      onCreated(await openCase({ title: title.trim(), transactionIds }));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "The case could not be opened. Nothing was saved.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form noValidate onSubmit={submit} aria-label="Open a new case" className="space-y-4">
      <FormField id="case-title" label="Case title" required hint="What is being investigated, for example the account or pattern." error={errors.title}>
        <input
          id="case-title"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (errors.title) setErrors((current) => ({ ...current, title: undefined }));
          }}
          maxLength={MAX_CASE_TITLE + 50}
          aria-required="true"
          aria-invalid={Boolean(errors.title)}
          aria-describedby={describedBy("case-title", { hint: true, error: errors.title })}
          className={inputClass}
        />
      </FormField>

      <fieldset aria-describedby={errors.transactions ? "err-case-transactions" : undefined}>
        <legend className="text-sm font-medium text-[var(--text)]">
          Transactions <span aria-hidden="true" className="text-[var(--primary)]">*</span>
          <span className="ml-2 text-xs font-normal text-[var(--muted-text)]">{selected.size} selected</span>
        </legend>
        <label className="relative mt-1.5 block">
          <span className="sr-only">Search transactions to link</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted-text)]" />
          <input
            id="case-tx-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by transaction or location"
            aria-invalid={Boolean(errors.transactions)}
            className={`${inputClass} mt-0 pl-9`}
          />
        </label>
        {linkable.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--muted-text)]">No saved transactions yet. Analyze a transaction first.</p>
        ) : (
          <ul className="mt-2 max-h-72 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]">
            {visible.map((t) => (
              <li key={t.recordId}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-[var(--surface-strong)]">
                  <input type="checkbox" checked={selected.has(t.recordId)} onChange={() => toggle(t.recordId)} className="size-4 accent-[var(--primary)]" />
                  <span className="ln-data min-w-0 flex-1 truncate text-sm text-[var(--text)]">{t.transactionId}</span>
                  <span className="ln-data hidden text-xs text-[var(--muted-text)] sm:inline">{formatAmount(t.amount, t.currency)}</span>
                  <RiskBadge risk={t.risk} />
                </label>
              </li>
            ))}
            {visible.length === 0 ? <li className="px-3 py-2 text-sm text-[var(--muted-text)]">No transactions match the search.</li> : null}
          </ul>
        )}
        {errors.transactions ? (
          <p id="err-case-transactions" className="mt-1.5 text-xs font-medium text-[var(--danger)]">{errors.transactions}</p>
        ) : null}
      </fieldset>

      {submitError ? <ErrorNotice>{submitError}</ErrorNotice> : null}

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={submitting} className="layernet-button layernet-button--primary px-4 py-2 text-sm">
          {submitting ? "Opening…" : "Open case"}
        </button>
        <button type="button" onClick={onCancel} className="layernet-button px-4 py-2 text-sm">
          Cancel
        </button>
      </div>
    </form>
  );
}

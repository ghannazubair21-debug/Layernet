"use client";

import { useState } from "react";
import { Filter, RotateCcw } from "lucide-react";
import { TRANSACTION_TYPES } from "@/lib/validation/transaction";
import { ROW_STATUS_LABEL, type RowStatus } from "@/lib/client/batches";

/** Applied filters, as sent to /api/batch-rows or /api/batches/[id]/rows. Empty strings mean "any". */
export type RowFilterValues = {
  risk: "" | "High" | "Medium" | "Low";
  status: "" | RowStatus;
  type: string;
  account: string;
  from: string;
  to: string;
  batchId: string;
};

export const EMPTY_FILTERS: RowFilterValues = { risk: "", status: "", type: "", account: "", from: "", to: "", batchId: "" };

export function filtersToQuery(filters: RowFilterValues): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
  return params.toString();
}

const control =
  "mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Controlled filter form. Values are applied on submit (not per keystroke), so
 * each request is a deliberate query. The account ID is sent to this app's
 * server only, where it is pseudonymised before it is compared.
 */
export default function RowFilters({
  initial,
  onApply,
  showBatch,
  idPrefix,
}: {
  initial: RowFilterValues;
  onApply: (values: RowFilterValues) => void;
  showBatch: boolean;
  idPrefix: string;
}) {
  const [values, setValues] = useState<RowFilterValues>(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof RowFilterValues, string>>>({});
  const set = (key: keyof RowFilterValues) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues((current) => ({ ...current, [key]: event.target.value }));
  const id = (key: string) => `${idPrefix}-${key}`;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (values.batchId.trim() && !UUID.test(values.batchId.trim())) found.batchId = "Enter a full batch ID.";
    if (values.from && values.to && values.from > values.to) found.to = "The end date is before the start date.";
    setErrors(found);
    if (Object.keys(found).length === 0) onApply(values);
  };
  const reset = () => {
    setValues(EMPTY_FILTERS);
    setErrors({});
    onApply(EMPTY_FILTERS);
  };
  const errorFor = (key: keyof RowFilterValues) =>
    errors[key] ? <p id={`${id(key)}-error`} className="mt-1 text-xs text-[var(--danger-text)]">{errors[key]}</p> : null;

  return (
    <form onSubmit={submit} noValidate aria-label="Filter rows" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <label htmlFor={id("risk")} className="text-xs font-medium text-[var(--muted-text)]">Risk level</label>
        <select id={id("risk")} value={values.risk} onChange={set("risk")} className={control}>
          <option value="">Any</option>
          <option value="High">High (85–100)</option>
          <option value="Medium">Medium (60–84)</option>
          <option value="Low">Low (0–59)</option>
        </select>
      </div>
      <div>
        <label htmlFor={id("status")} className="text-xs font-medium text-[var(--muted-text)]">Processing status</label>
        <select id={id("status")} value={values.status} onChange={set("status")} className={control}>
          <option value="">Any</option>
          {(Object.keys(ROW_STATUS_LABEL) as RowStatus[]).map((status) => (
            <option key={status} value={status}>{ROW_STATUS_LABEL[status]}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={id("type")} className="text-xs font-medium text-[var(--muted-text)]">Transaction type</label>
        <select id={id("type")} value={values.type} onChange={set("type")} className={control}>
          <option value="">Any</option>
          {TRANSACTION_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={id("account")} className="text-xs font-medium text-[var(--muted-text)]">Account ID</label>
        <input id={id("account")} value={values.account} onChange={set("account")} maxLength={256} autoComplete="off" placeholder="Exact account ID" className={control} />
      </div>
      <div>
        <label htmlFor={id("from")} className="text-xs font-medium text-[var(--muted-text)]">Event date from (UTC)</label>
        <input id={id("from")} type="date" value={values.from} onChange={set("from")} className={control} />
      </div>
      <div>
        <label htmlFor={id("to")} className="text-xs font-medium text-[var(--muted-text)]">Event date to (UTC)</label>
        <input
          id={id("to")}
          type="date"
          value={values.to}
          onChange={set("to")}
          aria-invalid={Boolean(errors.to)}
          aria-describedby={errors.to ? `${id("to")}-error` : undefined}
          className={control}
        />
        {errorFor("to")}
      </div>
      {showBatch ? (
        <div>
          <label htmlFor={id("batchId")} className="text-xs font-medium text-[var(--muted-text)]">Batch ID</label>
          <input
            id={id("batchId")}
            value={values.batchId}
            onChange={set("batchId")}
            autoComplete="off"
            spellCheck={false}
            placeholder="Full batch ID"
            aria-invalid={Boolean(errors.batchId)}
            aria-describedby={errors.batchId ? `${id("batchId")}-error` : undefined}
            className={control}
          />
          {errorFor("batchId")}
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <button type="submit" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
          <Filter aria-hidden="true" className="size-4" /> Apply
        </button>
        <button type="button" onClick={reset} className="layernet-button px-3 py-2 text-sm">
          <RotateCcw aria-hidden="true" className="size-4" /> Reset
        </button>
      </div>
    </form>
  );
}

import React from "react";
import { cn } from "@/lib/utils";
import { CASE_STATUS_LABELS, DISPOSITION_LABELS, type CaseDisposition, type CaseStatus } from "@/lib/records/cases";

const STATUS_STYLES: Record<CaseStatus, string> = {
  open: "bg-[var(--info-tint)] text-[var(--info-text)]",
  in_review: "bg-[var(--warning-tint)] text-[var(--warning-text)]",
  escalated: "bg-[var(--danger-tint)] text-[var(--danger-text)]",
  closed: "bg-[var(--surface-strong)] text-[var(--muted-text)]",
};

export function CaseStatusBadge({ status, className }: { status: CaseStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_STYLES[status], className)}>
      {CASE_STATUS_LABELS[status]}
    </span>
  );
}

/** The analyst's conclusion. Shown as text, never coloured like a model score. */
export function DispositionLabel({ disposition }: { disposition: CaseDisposition }) {
  return <span className="text-xs font-medium text-[var(--text)]">{DISPOSITION_LABELS[disposition]}</span>;
}

export const inputClass =
  "mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] transition-colors placeholder:text-[var(--muted-text)] hover:border-[var(--rose-soft)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]";

/** Label, optional hint and validation message for one control. The control sets aria-invalid / aria-describedby itself. */
export function FormField({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-[var(--text)]">
          {label}
        </label>
        {required ? <span aria-hidden="true" className="text-sm text-[var(--primary)]">*</span> : null}
      </div>
      {children}
      {hint ? <p id={`hint-${id}`} className="mt-1.5 text-xs text-[var(--muted-text)]">{hint}</p> : null}
      {error ? <p id={`err-${id}`} className="mt-1.5 text-xs font-medium text-[var(--danger)]">{error}</p> : null}
    </div>
  );
}

/** aria-describedby for a control inside FormField. */
export function describedBy(id: string, { hint, error }: { hint?: boolean; error?: string }): string | undefined {
  const ids = [hint ? `hint-${id}` : null, error ? `err-${id}` : null].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

export function ErrorNotice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--text)]">
      {children}
    </p>
  );
}

const dateFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
export const formatCaseTime = (iso: string) => `${dateFormatter.format(new Date(iso))} UTC`;

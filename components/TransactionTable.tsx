"use client";

import React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { Transaction } from "@/lib/types";
import { formatAmount } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { DECISION_HEADING, DECISION_LABELS } from "@/lib/transactionStatus";
import { formatScore } from "@/lib/assessmentView";

const localFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const utcFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/**
 * Shown in the viewer's own time zone, as it was entered on the Analysis form; the UTC time the model
 * reads is in the tooltip. Rows load only in the browser (after mount), so this never runs on the server.
 */
function TimeCell({ timestamp }: { timestamp: string }) {
  const date = new Date(timestamp);
  return <time dateTime={timestamp} title={`${utcFormatter.format(date)} UTC`}>{localFormatter.format(date)}</time>;
}

export type TransactionSortKey = "timestamp" | "amount";
export type TransactionSort = { key: TransactionSortKey; dir: "asc" | "desc" };

const STATUS_STYLES: Record<Transaction["status"], string> = {
  Cleared: "bg-[var(--success-tint)] text-[var(--success-text)]",
  Reviewed: "bg-[var(--warning-tint)] text-[var(--warning-text)]",
  Flagged: "bg-[var(--danger-tint)] text-[var(--danger-text)]",
  Unscored: "bg-[var(--surface-strong)] text-[var(--muted-text)]",
};

/** Model scores (0–1) and historical rules scores (0–100) are on different scales, so the cell names which. */
function ScoreCell({ t }: { t: Transaction }) {
  if (!t.assessment) return <span className="text-[var(--muted-text)]">—</span>;
  return (
    <span title={t.assessment.assessorLabel}>
      {formatScore(t.assessment)}
      {t.assessment.assessorKind === "model" ? null : (
        <span className="ml-1 text-[10px] uppercase tracking-wide text-[var(--muted-text)]">older rules</span>
      )}
    </span>
  );
}

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey?: TransactionSortKey;
  sort?: TransactionSort;
  onSort?: (key: TransactionSortKey) => void;
  className?: string;
}) {
  if (!sortKey || !onSort) {
    return <th className={cn("px-4 py-3 text-left", className)}>{label}</th>;
  }
  const active = sort?.key === sortKey;
  const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th className={cn("px-4 py-3 text-left", className)} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 uppercase tracking-[0.06em] transition-colors hover:text-[var(--primary)]"
      >
        {label}
        <Icon aria-hidden="true" className={cn("size-3", active ? "text-[var(--primary)]" : "opacity-50")} />
      </button>
    </th>
  );
}

/** Responsive transaction presentation: table on wide screens, cards below (lg for full, md for compact). */
export default function TransactionTable({
  transactions,
  onRowClick,
  sort,
  onSort,
  compact = false,
}: {
  transactions: Transaction[];
  /** Compact mode drops Type and Status columns so the table fits narrow panels. */
  compact?: boolean;
  onRowClick?: (transaction: Transaction) => void;
  sort?: TransactionSort;
  onSort?: (key: TransactionSortKey) => void;
}) {
  return (
    <>
      {/* Desktop / tablet table */}
      <div className={cn("hidden overflow-x-auto", compact ? "md:block" : "lg:block")}>
        <table className={cn("w-full border-collapse text-sm", !compact && "min-w-[820px]")}>
          <thead>
            <tr className="bg-[var(--surface-strong)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--muted-text)]">
              <SortHeader label="Transaction" />
              <SortHeader label="Amount" sortKey="amount" sort={sort} onSort={onSort} />
              {!compact && <SortHeader label="Type" />}
              <SortHeader label={DECISION_HEADING} />
              <SortHeader label="Risk score" />
              <SortHeader label="Time" sortKey="timestamp" sort={sort} onSort={onSort} />
            </tr>
          </thead>
          <tbody>
            {transactions.map((t) => (
              <tr
                key={t.transactionId}
                // Whole-row click is a pointer convenience only; keyboard and screen-reader users get a real
                // button in the first cell, so the row keeps its table semantics (no role="button" on <tr>).
                onClick={onRowClick ? () => onRowClick(t) : undefined}
                className={cn(
                  "border-t border-[var(--border)] transition-colors",
                  onRowClick && "cursor-pointer hover:bg-[var(--rose-tint)]/50 focus-within:bg-[var(--rose-tint)]/50",
                )}
              >
                <td className="ln-data px-4 py-3 font-medium text-[var(--text)]">
                  {onRowClick ? (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onRowClick(t);
                      }}
                      aria-label={`View details for ${t.transactionId}`}
                      className="rounded text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                    >
                      {t.transactionId}
                    </button>
                  ) : (
                    t.transactionId
                  )}
                </td>
                <td className="ln-data px-4 py-3 text-[var(--text)]">{formatAmount(t.amount, t.currency)}</td>
                {!compact && <td className="px-4 py-3 text-[var(--muted-text)]">{t.type}</td>}
                <td className="px-4 py-3">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLES[t.status])}>
                    {DECISION_LABELS[t.status]}
                  </span>
                </td>
                <td className="ln-data px-4 py-3 text-[var(--text)]"><ScoreCell t={t} /></td>
                <td className="ln-data px-4 py-3 text-xs text-[var(--muted-text)]"><TimeCell timestamp={t.timestamp} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className={cn("grid gap-2.5", compact ? "md:hidden" : "sm:grid-cols-2 lg:hidden")}>
        {transactions.map((t) => {
          const cardBody = (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="ln-data truncate text-sm font-medium text-[var(--text)]">{t.transactionId}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLES[t.status])}>{DECISION_LABELS[t.status]}</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="ln-data text-lg font-semibold text-[var(--text)]">{formatAmount(t.amount, t.currency)}</span>
                <span className="ln-data text-xs text-[var(--muted-text)]"><ScoreCell t={t} /></span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted-text)]">
                <span>{t.type}</span>
                {t.channel ? <span>{t.channel}</span> : null}
              </div>
              <p className="ln-data mt-1.5 text-[11px] text-[var(--muted-text)]"><TimeCell timestamp={t.timestamp} /></p>
            </>
          );
          return (
            <li key={t.transactionId}>
              {onRowClick ? (
                <button
                  type="button"
                  onClick={() => onRowClick(t)}
                  aria-label={`View details for ${t.transactionId}`}
                  className="layernet-card block w-full p-3.5 text-left transition-colors active:bg-[var(--rose-tint)]/60"
                >
                  {cardBody}
                </button>
              ) : (
                <div className="layernet-card p-3.5">{cardBody}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

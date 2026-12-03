import Link from "next/link";
import DecisionBadge from "@/components/DecisionBadge";
import RiskBadge from "@/components/RiskBadge";
import { formatAmount } from "@/lib/currency";
import { formatUtc } from "@/lib/format";
import { ROW_STATUS_LABEL, shortId, type BatchRowView } from "@/lib/client/batches";
import { cn } from "@/lib/utils";

/**
 * Batch rows in three views:
 *  - "results": server-calculated scores first (processed rows link to the saved transaction);
 *  - "preview": accepted rows before confirmation (no scores exist yet);
 *  - "problems": rejected, duplicate and failed rows with their reasons.
 * A table from the lg breakpoint, cards below it.
 */
type Mode = "results" | "preview" | "problems";

const th = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-[var(--muted-text)]";
const td = "px-3 py-2.5 align-top text-sm";

function Amount({ row }: { row: BatchRowView }) {
  return row.amount === null || row.currency === null ? <span className="text-[var(--muted-text)]">—</span> : <span className="ln-data">{formatAmount(row.amount, row.currency)}</span>;
}

function Reasons({ row }: { row: BatchRowView }) {
  if (row.issues.length === 0) return <span className="text-[var(--muted-text)]">—</span>;
  return (
    <ul className="space-y-0.5">
      {row.issues.map((issue, index) => (
        <li key={index} className="text-sm text-[var(--text)]">
          {issue.path ? <span className="ln-data mr-1 text-xs text-[var(--muted-text)]">{issue.path}:</span> : null}
          {issue.message}
        </li>
      ))}
    </ul>
  );
}

function TransactionRef({ row }: { row: BatchRowView }) {
  const label = row.sourceTransactionId ?? <span className="text-[var(--muted-text)]">(no valid ID)</span>;
  if (row.transactionId && (row.status === "processed" || row.status === "duplicate")) {
    return (
      <Link href={`/transactions/${row.transactionId}`} className="ln-data font-medium text-[var(--primary)] underline-offset-2 hover:underline">
        {label}
        {row.status === "duplicate" ? <span className="sr-only"> (open the already-saved transaction)</span> : null}
      </Link>
    );
  }
  return <span className="ln-data">{label}</span>;
}

function Score({ row }: { row: BatchRowView }) {
  if (row.score === null || row.risk === null || row.decision === null) {
    return <span className="text-xs text-[var(--muted-text)]">{ROW_STATUS_LABEL[row.status]}</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="ln-data w-8 text-base font-semibold">{row.score}</span>
      <RiskBadge risk={row.risk} />
      <DecisionBadge decision={row.decision} />
    </div>
  );
}

export default function RowsTable({ rows, mode, caption, showBatch = false }: { rows: BatchRowView[]; mode: Mode; caption: string; showBatch?: boolean }) {
  const batchCell = (row: BatchRowView) => (
    <Link href={`/batches/${row.batchId}`} className="ln-data text-xs text-[var(--primary)] underline-offset-2 hover:underline">
      {shortId(row.batchId)} · row {row.rowNumber}
    </Link>
  );
  return (
    <>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse">
          <caption className="sr-only">{caption}</caption>
          <thead className="border-b border-[var(--border)]">
            <tr>
              {mode === "results" ? <th scope="col" className={th}>Score · risk · decision</th> : <th scope="col" className={th}>Row</th>}
              <th scope="col" className={th}>Transaction ID</th>
              {mode === "problems" ? (
                <>
                  <th scope="col" className={th}>Outcome</th>
                  <th scope="col" className={th}>Reason</th>
                </>
              ) : (
                <>
                  <th scope="col" className={th}>Event time (UTC)</th>
                  <th scope="col" className={cn(th, "text-right")}>Amount</th>
                  <th scope="col" className={th}>Type · channel</th>
                  <th scope="col" className={th}>Location</th>
                  {mode === "preview" ? <th scope="col" className={th}>Account ID</th> : null}
                </>
              )}
              {showBatch ? <th scope="col" className={th}>Batch</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((row) => (
              <tr key={`${row.batchId}-${row.rowNumber}`}>
                <td className={td}>{mode === "results" ? <Score row={row} /> : <span className="ln-data">{row.rowNumber}</span>}</td>
                <td className={td}><TransactionRef row={row} /></td>
                {mode === "problems" ? (
                  <>
                    <td className={td}>{ROW_STATUS_LABEL[row.status]}</td>
                    <td className={td}><Reasons row={row} /></td>
                  </>
                ) : (
                  <>
                    <td className={cn(td, "ln-data whitespace-nowrap")}>{row.eventTime ? formatUtc(row.eventTime) : "—"}</td>
                    <td className={cn(td, "text-right whitespace-nowrap")}><Amount row={row} /></td>
                    <td className={td}>{row.type ?? "—"} · {row.channel ?? "—"}</td>
                    <td className={td}>{row.location ?? "—"}</td>
                    {mode === "preview" ? <td className={td}>{row.hasAccountRef ? "Supplied (pseudonymised)" : "Not supplied"}</td> : null}
                  </>
                )}
                {showBatch ? <td className={td}>{batchCell(row)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-[var(--border)] lg:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={`${row.batchId}-${row.rowNumber}`} className="space-y-1.5 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TransactionRef row={row} />
              <span className="ln-data text-xs text-[var(--muted-text)]">row {row.rowNumber}</span>
            </div>
            {mode === "results" ? <Score row={row} /> : null}
            {mode === "problems" ? (
              <>
                <p className="text-xs font-semibold text-[var(--muted-text)]">{ROW_STATUS_LABEL[row.status]}</p>
                <Reasons row={row} />
              </>
            ) : (
              <p className="text-sm text-[var(--muted-text)]">
                <Amount row={row} /> · {row.type ?? "—"} · {row.channel ?? "—"} · {row.location ?? "—"}
                <br />
                <span className="ln-data text-xs">{row.eventTime ? formatUtc(row.eventTime) : "—"}</span>
              </p>
            )}
            {showBatch ? batchCell(row) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

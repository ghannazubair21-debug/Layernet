import Link from "next/link";
import { ChevronRight } from "lucide-react";
import DecisionBadge from "@/components/DecisionBadge";
import RiskBadge from "@/components/RiskBadge";
import type { SavedTransaction } from "@/lib/client/types";
import { formatAmount } from "@/lib/currency";
import { formatUtc } from "@/lib/format";

/** Saved transactions as a table on wide screens and as cards on small screens. Every row opens its result page. */
export default function TransactionTable({ items, caption }: { items: SavedTransaction[]; caption: string }) {
  return (
    <>
      <div className="hidden overflow-x-auto xl:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-[var(--border)] text-[var(--muted-text)]">
              <th scope="col" className="layernet-label px-4 py-2.5">Transaction</th>
              <th scope="col" className="layernet-label px-4 py-2.5">Time (UTC)</th>
              <th scope="col" className="layernet-label px-4 py-2.5 text-right">Amount</th>
              <th scope="col" className="layernet-label px-4 py-2.5">Type / channel</th>
              <th scope="col" className="layernet-label px-4 py-2.5 text-right">Score</th>
              <th scope="col" className="layernet-label px-4 py-2.5">Risk / decision</th>
              <th scope="col" className="px-2 py-2.5"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((tx) => (
              <tr key={tx.id} className="transition-colors hover:bg-[var(--surface-strong)]">
                <th scope="row" className="px-4 py-2.5 font-normal">
                  <Link href={`/transactions/${tx.id}`} className="ln-data whitespace-nowrap font-medium text-[var(--primary)] hover:text-[var(--primary-hover)] hover:underline">
                    {tx.transactionId}
                  </Link>
                  <p className="truncate text-xs text-[var(--muted-text)]">{tx.location ?? "Location not recorded"}</p>
                </th>
                <td className="whitespace-nowrap px-4 py-2.5 text-[var(--muted-text)]">{formatUtc(tx.eventTime).replace(" UTC", "")}</td>
                <td className="ln-data whitespace-nowrap px-4 py-2.5 text-right text-[var(--text)]">{formatAmount(tx.amount, tx.currency)}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-[var(--text)]">{tx.type} · {tx.channel ?? "–"}</td>
                <td className="ln-data px-4 py-2.5 text-right font-semibold text-[var(--text)]">{tx.score}</td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    <RiskBadge risk={tx.risk} />
                    <DecisionBadge decision={tx.decision} />
                  </div>
                </td>
                <td className="px-2 py-2.5">
                  <Link href={`/transactions/${tx.id}`} aria-label={`Open result for ${tx.transactionId}`} className="flex rounded p-1 text-[var(--muted-text)] hover:text-[var(--primary)]">
                    <ChevronRight aria-hidden="true" className="size-4" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-[var(--border)] xl:hidden" aria-label={caption}>
        {items.map((tx) => (
          <li key={tx.id}>
            <Link href={`/transactions/${tx.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-[var(--surface-strong)]">
              <div className="min-w-0 flex-1">
                <p className="ln-data truncate text-sm font-medium text-[var(--primary)]">{tx.transactionId}</p>
                <p className="truncate text-xs text-[var(--muted-text)]">
                  {formatAmount(tx.amount, tx.currency)} · {tx.type} · {formatUtc(tx.eventTime)}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <RiskBadge risk={tx.risk} />
                  <DecisionBadge decision={tx.decision} />
                </div>
              </div>
              <span className="ln-data text-lg font-semibold text-[var(--text)]">{tx.score}</span>
              <ChevronRight aria-hidden="true" className="size-4 text-[var(--muted-text)]" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

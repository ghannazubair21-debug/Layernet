import type { RecordsMode } from "@/lib/records/RecordsMode";
import { LIST_CAP_NOTICE, isListCapped } from "@/lib/records/recordsWording";

/** G6: says so when a signed-in list stopped at the server's cap. Renders nothing otherwise. */
export default function ListCapNotice({ mode, count, className }: { mode: RecordsMode; count: number; className?: string }) {
  if (!isListCapped(mode, count)) return null;
  return (
    <p role="note" className={`rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-tint)] px-4 py-2.5 text-xs text-[var(--text)] ${className ?? ""}`}>
      {LIST_CAP_NOTICE}
    </p>
  );
}

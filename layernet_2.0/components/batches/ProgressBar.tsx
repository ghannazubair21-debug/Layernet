import { cn } from "@/lib/utils";

/** Accessible progress bar for batch processing (real counts only). */
export default function ProgressBar({ done, total, label, className }: { done: number; total: number; label: string; className?: string }) {
  const percent = total === 0 ? 100 : Math.min(100, Math.round((done / total) * 100));
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-center justify-between text-xs text-[var(--muted-text)]">
        <span>{label}</span>
        <span className="ln-data">
          {done.toLocaleString("en-US")} / {total.toLocaleString("en-US")} ({percent}%)
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${total} rows done`}
        className="h-2 overflow-hidden rounded-full bg-[var(--surface-strong)]"
      >
        <div className="h-full rounded-full bg-[var(--primary)] transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

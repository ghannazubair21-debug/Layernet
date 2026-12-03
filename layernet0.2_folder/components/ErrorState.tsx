"use client";

import { AlertTriangle, RotateCcw } from "lucide-react";

/** Error panel for a failed API load, with the server's safe message and a working retry button. */
export default function ErrorState({ title = "Could not load data", message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-[var(--danger-tint)] text-[var(--danger-text)]">
        <AlertTriangle aria-hidden="true" className="size-6" />
      </span>
      <p className="text-sm font-semibold text-[var(--text)]">{title}</p>
      <p className="max-w-md text-sm text-[var(--muted-text)]">{message}</p>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="layernet-button px-4 py-2 text-sm">
          <RotateCcw aria-hidden="true" className="size-4" /> Try again
        </button>
      ) : null}
    </div>
  );
}

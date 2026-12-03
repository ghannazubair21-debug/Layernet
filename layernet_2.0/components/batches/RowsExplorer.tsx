"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, SearchX } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { ApiError, apiRequest } from "@/lib/client/api";
import type { RowPage } from "@/lib/client/batches";
import RowFilters, { filtersToQuery, type RowFilterValues } from "./RowFilters";
import RowsTable from "./RowsTable";

const PAGE_SIZE = 50;

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; page: RowPage };

/**
 * Filterable, paginated rows (results across batches, or within one batch).
 * `refreshKey` reloads the current page without resetting filters (used while
 * a batch is processing).
 */
export default function RowsExplorer({
  endpoint,
  initialFilters,
  showBatchFilter,
  sort = "priority",
  mode = "results",
  caption,
  refreshKey = 0,
  idPrefix,
  emptyTitle = "No matching rows",
  emptySubtitle = "Change or reset the filters.",
  defaultStatus,
}: {
  endpoint: string;
  initialFilters: RowFilterValues;
  showBatchFilter: boolean;
  sort?: "priority" | "row";
  mode?: "results" | "problems";
  caption: string;
  refreshKey?: number;
  idPrefix: string;
  emptyTitle?: string;
  emptySubtitle?: string;
  /** Status list used while the status filter is "Any" (e.g. only problem rows). */
  defaultStatus?: string;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const query = filtersToQuery(!filters.status && defaultStatus ? { ...filters, status: defaultStatus as RowFilterValues["status"] } : filters);
    apiRequest<RowPage>(`${endpoint}?${query}${query ? "&" : ""}sort=${sort}&limit=${PAGE_SIZE}&offset=${offset}`, { signal: controller.signal })
      .then((page) => setState({ status: "ready", page }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: error instanceof ApiError ? error.message : "Unexpected error." });
      });
    return () => controller.abort();
  }, [endpoint, filters, offset, sort, refreshKey, attempt, defaultStatus]);

  const apply = (values: RowFilterValues) => {
    setState({ status: "loading" });
    setOffset(0);
    setFilters(values);
  };

  const total = state.status === "ready" ? state.page.total : 0;
  return (
    <div>
      <div className="border-b border-[var(--border)] px-4 py-4 sm:px-5">
        <RowFilters initial={initialFilters} onApply={apply} showBatch={showBatchFilter} idPrefix={idPrefix} />
      </div>
      <div aria-live="polite" aria-busy={state.status === "loading"}>
        {state.status === "loading" ? (
          <div className="p-4"><SkeletonRows rows={5} /></div>
        ) : state.status === "error" ? (
          <ErrorState message={state.message} onRetry={() => setAttempt((value) => value + 1)} />
        ) : state.page.items.length === 0 ? (
          <EmptyState icon={SearchX} title={emptyTitle} subtitle={emptySubtitle} />
        ) : (
          <>
            <RowsTable rows={state.page.items} mode={mode} caption={caption} showBatch={showBatchFilter} />
            <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3 text-sm sm:px-5">
              <span className="text-[var(--muted-text)]">
                {(offset + 1).toLocaleString("en-US")}–{Math.min(offset + PAGE_SIZE, total).toLocaleString("en-US")} of {total.toLocaleString("en-US")}
              </span>
              <span className="flex gap-2">
                <button type="button" className="layernet-button px-3 py-1.5 text-sm disabled:opacity-50" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  <ChevronLeft aria-hidden="true" className="size-4" /> Previous
                </button>
                <button type="button" className="layernet-button px-3 py-1.5 text-sm disabled:opacity-50" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  Next <ChevronRight aria-hidden="true" className="size-4" />
                </button>
              </span>
            </nav>
          </>
        )}
      </div>
    </div>
  );
}

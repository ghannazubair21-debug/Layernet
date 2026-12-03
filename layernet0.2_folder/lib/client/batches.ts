"use client";

import type { AuditEventView } from "@/lib/server/audit";
import type { ApiKeyView } from "@/lib/server/auth/apiKeys";
import type { BatchRowView, BatchStatus, BatchSummary, RowStatus } from "@/lib/server/ingestion/batches";
import { ApiError } from "./api";

/** JSON shapes of the bulk-ingestion API (type-only imports: nothing server-side reaches the browser bundle). */
export type { ApiKeyView, AuditEventView, BatchRowView, BatchStatus, BatchSummary, RowStatus };
export type BatchList = { items: BatchSummary[] };
export type BatchDetail = { batch: BatchSummary; events: AuditEventView[] };
export type RowPage = { items: BatchRowView[]; total: number };

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  awaiting_confirmation: "Awaiting confirmation",
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  partially_failed: "Partially failed",
  failed: "Failed",
  cancelled: "Discarded",
};

export const ROW_STATUS_LABEL: Record<RowStatus, string> = {
  invalid: "Rejected",
  duplicate: "Duplicate",
  pending: "Pending",
  processed: "Processed",
  failed: "Failed",
};

export const SOURCE_LABEL = { "csv-upload": "CSV upload", "json-upload": "JSON upload", api: "External API" } as const;

export const isActive = (status: BatchStatus) => status === "queued" || status === "processing";

/** Sends a file's text as the raw request body. The server validates everything again. */
export async function uploadBatchFile(file: File, format: "csv" | "json"): Promise<{ batch: BatchSummary }> {
  const text = await file.text();
  let response: Response;
  try {
    response = await fetch("/api/batches", {
      method: "POST",
      headers: { "Content-Type": format === "csv" ? "text/csv" : "application/json", "X-File-Name": encodeURIComponent(file.name) },
      body: text,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "The server could not be reached. Check that the app is running and try again.");
  }
  const payload = (await response.json().catch(() => null)) as { error?: string; batch?: BatchSummary } | null;
  if (!response.ok || !payload?.batch) {
    if (response.status === 401) {
      // A full page load on purpose: re-runs the server session check.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    }
    throw new ApiError(response.status, payload?.error ?? `The upload failed (HTTP ${response.status}).`);
  }
  return { batch: payload.batch };
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

import { UPLOAD_BATCH_ROWS, type CsvRow } from "@/lib/csv/transactionCsv";
import type { UploadOutcome, UploadRowResult } from "@/lib/server/transactions/csvUpload";
import { TRANSACTIONS_UPDATED_EVENT } from "@/lib/transactionStorage";
import type { RecordsMode } from "./RecordsMode";
import { requestRecordsJson } from "./serverRecords";
import { transactionStoreFor } from "./transactionStore";

export type UploadedRow = UploadRowResult & { line: number };

export interface UploadProgress {
  rows: UploadedRow[];
  referencesDropped: number;
}

async function uploadToServer(rows: readonly CsvRow[], progress: UploadProgress): Promise<void> {
  const outcome = await requestRecordsJson<UploadOutcome>("/api/transactions/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ records: rows.map((row) => row.record) }),
  });
  progress.rows.push(...outcome.results.map((result) => ({ ...result, line: rows[result.index].line })));
  progress.referencesDropped += outcome.referencesDropped;
}

/** Dev-only browser mode: the same model scores each row, and it is saved in this browser. */
async function uploadToBrowser(rows: readonly CsvRow[], progress: UploadProgress): Promise<void> {
  const store = transactionStoreFor("local");
  const saved = new Set((await store.list()).map((item) => item.transactionId));
  for (const [index, { line, record }] of rows.entries()) {
    const base = { index, line, sourceTransactionId: record.sourceTransactionId };
    if (saved.has(record.sourceTransactionId)) {
      progress.rows.push({ ...base, status: "duplicate" });
      continue;
    }
    const { analysis } = await store.analyzeAndSave({
      transactionId: record.sourceTransactionId,
      timestamp: record.eventTime,
      amount: record.amount,
      currency: record.currency,
      type: record.type,
      accountId: record.accountRef,
      channel: record.channel,
      location: record.location,
      deviceId: record.deviceRef,
    });
    const transactionId = record.sourceTransactionId;
    progress.rows.push(analysis.assessment
      ? { ...base, status: "scored", transactionId, decision: analysis.assessment.decision, score: analysis.assessment.score }
      : { ...base, status: "unscored", transactionId, reasons: analysis.unavailable?.reasons ?? [] });
  }
}

/**
 * Saves and scores the rows in batches, in the order given (oldest first).
 * When a batch fails the rest is not sent; `error` says why and `rows` holds
 * what was finished. Uploading the same file again skips what was saved.
 */
export async function uploadCsvRows(
  mode: RecordsMode,
  rows: readonly CsvRow[],
  onProgress: (done: number) => void,
): Promise<UploadProgress & { error: string | null }> {
  const progress: UploadProgress = { rows: [], referencesDropped: 0 };
  let error: string | null = null;
  try {
    for (let start = 0; start < rows.length; start += UPLOAD_BATCH_ROWS) {
      const batch = rows.slice(start, start + UPLOAD_BATCH_ROWS);
      await (mode === "server" ? uploadToServer : uploadToBrowser)(batch, progress);
      onProgress(progress.rows.length);
    }
  } catch (reason) {
    error = reason instanceof Error ? reason.message : "The upload stopped. Check your connection and try again.";
  }
  window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATED_EVENT));
  return { ...progress, error };
}

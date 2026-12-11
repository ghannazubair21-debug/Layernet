"use client";

import { useEffect, useMemo, useState } from "react";
import { formatScore } from "@/lib/assessmentView";
import { Trash2, Upload } from "lucide-react";
import Panel from "@/components/Panel";
import { formatAmount } from "@/lib/currency";
import { IMPORT_BATCH_SIZE, RecordsApiError, importLegacyBatch, type ImportBatchOutcome } from "@/lib/records/serverRecords";
import { transactionService } from "@/lib/transactionService";
import { TRANSACTIONS_UPDATED_EVENT, readLocalHistoryForImport, type LocalHistorySnapshot } from "@/lib/transactionStorage";
import type { Transaction } from "@/lib/types";

type Stage =
  | { kind: "idle" }
  | { kind: "preview" }
  | { kind: "importing"; done: number; total: number }
  | { kind: "finished"; totals: ImportTotals; failure: string | null };

interface ImportTotals {
  batches: string[];
  sent: number;
  imported: number;
  duplicates: number;
  rejected: Array<{ sourceTransactionId: string | null; reason: string }>;
  referencesDropped: number;
}

const PREVIEW_ROWS = 8;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
}

/**
 * Explicit import of this browser's legacy history into the signed-in
 * workspace (DATA_CONTRACT_v1 §6.4): read-only preview, a confirmation, then
 * batches the server validates, pseudonymizes, de-duplicates and audits.
 * Nothing here ever changes or deletes the browser copy; clearing it is a
 * separate, confirmed action.
 */
export default function LegacyImportPanel({ savedTransactionIds }: { savedTransactionIds: ReadonlySet<string> }) {
  // Read after mount: localStorage does not exist during server rendering.
  const [snapshot, setSnapshot] = useState<LocalHistorySnapshot | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setSnapshot(readLocalHistoryForImport());
    });
    return () => {
      active = false;
    };
  }, []);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearMessage, setClearMessage] = useState("");

  const records: Transaction[] = useMemo(() => (snapshot?.status === "ok" ? snapshot.records : []), [snapshot]);
  const summary = useMemo(() => ({
    unknownCurrency: records.filter((record) => !record.currency).length,
    withIdentifiers: records.filter((record) => record.accountId || record.deviceId || record.deviceInfo?.id).length,
    alreadySaved: records.filter((record) => savedTransactionIds.has(record.transactionId)).length,
  }), [records, savedTransactionIds]);

  const runImport = async () => {
    const batches = chunk(records, IMPORT_BATCH_SIZE);
    const totals: ImportTotals = { batches: [], sent: 0, imported: 0, duplicates: 0, rejected: [], referencesDropped: 0 };
    let failure: string | null = null;
    setStage({ kind: "importing", done: 0, total: records.length });
    for (const batch of batches) {
      try {
        const outcome: ImportBatchOutcome = await importLegacyBatch(batch);
        totals.batches.push(outcome.importBatchId);
        totals.sent += outcome.received;
        totals.imported += outcome.imported;
        totals.duplicates += outcome.duplicates.length;
        totals.rejected.push(...outcome.rejected.map(({ sourceTransactionId, reason }) => ({ sourceTransactionId, reason })));
        totals.referencesDropped += outcome.referencesDropped;
        setStage({ kind: "importing", done: totals.sent, total: records.length });
      } catch (error) {
        failure = `${error instanceof RecordsApiError ? error.message : "The import could not be completed."} ${
          records.length - totals.sent
        } record(s) were not sent; batches already completed are saved. Running the import again skips them as duplicates.`;
        break;
      }
    }
    window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATED_EVENT));
    setStage({ kind: "finished", totals, failure });
  };

  const clearBrowserCopy = async () => {
    try {
      await transactionService.clear();
      setSnapshot(readLocalHistoryForImport());
      setConfirmingClear(false);
      setStage({ kind: "idle" });
      setClearMessage("This browser's copy was cleared. Records saved in your workspace are not affected.");
    } catch {
      setClearMessage("This browser's copy could not be cleared. Check browser storage permissions and try again.");
    }
  };

  const hasLocalData = snapshot?.status === "ok" || snapshot?.status === "unreadable";

  return (
    <Panel title="Browser history on this device" className="ln-enter lg:col-span-2">
      {snapshot === null ? (
        <p className="text-sm text-[var(--muted-text)]">Checking this browser for earlier history…</p>
      ) : snapshot.status === "empty" ? (
        <p className="text-sm text-[var(--muted-text)]">There is no earlier history saved in this browser, so there is nothing to import.</p>
      ) : snapshot.status === "unreadable" ? (
        <p role="alert" className="text-sm text-[var(--text)]">{snapshot.message} It can only be cleared.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-[var(--text)]">
            <span className="ln-data font-semibold">{records.length}</span> record(s) from before sign-in are saved only in this browser.
            {snapshot.unreadableRecords > 0 ? ` ${snapshot.unreadableRecords} damaged record(s) cannot be imported and are left as they are.` : ""}
          </p>
          <p className="text-xs text-[var(--muted-text)]">
            Importing copies them into your workspace once you confirm. Their scores are kept exactly as saved and marked as
            legacy: the scoring version, time and inputs were never recorded, so they are not presented as new assessments.
            Missing currencies stay unknown. Account and device IDs are stored only as pseudonyms. The browser copy is not changed.
          </p>

          {stage.kind === "idle" ? (
            <button type="button" onClick={() => setStage({ kind: "preview" })} className="layernet-button px-4 py-2 text-sm">
              <Upload aria-hidden="true" className="size-4 text-[var(--primary)]" /> Review import
            </button>
          ) : null}

          {stage.kind === "preview" ? (
            <div className="space-y-3 rounded-lg border border-[var(--border)] p-3">
              <ul className="space-y-1 text-sm text-[var(--text)]">
                <li>{records.length} record(s) will be sent in {Math.ceil(records.length / IMPORT_BATCH_SIZE)} batch(es).</li>
                <li>{summary.alreadySaved} appear to be saved in your workspace already and will be skipped, not overwritten.</li>
                <li>{summary.unknownCurrency} have no recorded currency and will be imported as currency unknown.</li>
                <li>{summary.withIdentifiers} include an account or device ID, which will be stored only as a pseudonym.</li>
              </ul>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">First records to be imported</caption>
                  <thead className="text-[var(--muted-text)]">
                    <tr>
                      <th scope="col" className="py-1 pr-3 font-medium">Transaction ID</th>
                      <th scope="col" className="py-1 pr-3 font-medium">Time (UTC)</th>
                      <th scope="col" className="py-1 pr-3 font-medium">Amount</th>
                      <th scope="col" className="py-1 font-medium">Saved score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.slice(0, PREVIEW_ROWS).map((record) => (
                      <tr key={record.transactionId} className="border-t border-[var(--border)]">
                        <td className="ln-data py-1 pr-3">{record.transactionId}</td>
                        <td className="ln-data py-1 pr-3">{record.timestamp.replace("T", " ").slice(0, 16)}</td>
                        <td className="ln-data py-1 pr-3">{formatAmount(record.amount, record.currency)}</td>
                        <td className="ln-data py-1">{record.assessment ? `${formatScore(record.assessment)} (legacy)` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {records.length > PREVIEW_ROWS ? (
                  <p className="mt-1 text-xs text-[var(--muted-text)]">…and {records.length - PREVIEW_ROWS} more.</p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void runImport()} className="layernet-button px-4 py-2 text-sm font-semibold">
                  Import {records.length} record(s)
                </button>
                <button type="button" onClick={() => setStage({ kind: "idle" })} className="layernet-button px-4 py-2 text-sm">
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          {stage.kind === "importing" ? (
            <p role="status" className="text-sm text-[var(--text)]">
              Importing… {stage.done} of {stage.total} sent.
            </p>
          ) : null}

          {stage.kind === "finished" ? (
            <div role="status" className="space-y-1 rounded-lg border border-[var(--border)] p-3 text-sm text-[var(--text)]">
              <p className="font-semibold">
                Imported {stage.totals.imported}, skipped {stage.totals.duplicates} already saved, rejected {stage.totals.rejected.length}.
              </p>
              {stage.totals.referencesDropped > 0 ? (
                <p>{stage.totals.referencesDropped} account/device ID(s) were not stored because pseudonymization is not configured on the server.</p>
              ) : null}
              {stage.totals.rejected.slice(0, 10).map((item, index) => (
                <p key={`${item.sourceTransactionId}-${index}`} className="text-xs text-[var(--muted-text)]">
                  {item.sourceTransactionId ?? "(no ID)"}: {item.reason}
                </p>
              ))}
              {stage.failure ? <p role="alert" className="text-[var(--danger)]">{stage.failure}</p> : null}
              {stage.totals.batches.length > 0 ? (
                <p className="text-xs text-[var(--muted-text)]">Recorded in the audit log as {stage.totals.batches.length} import batch(es).</p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {hasLocalData ? (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          {confirmingClear ? (
            <div className="rounded-lg bg-[var(--danger-tint)] p-3">
              <p className="text-sm text-[var(--danger-text)]">
                Delete this browser&apos;s copy of its history? Records already imported into your workspace stay saved. This cannot be undone.
              </p>
              <div className="mt-2.5 flex gap-2">
                <button type="button" onClick={() => void clearBrowserCopy()} className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-semibold text-[var(--surface)] transition-opacity hover:opacity-90">
                  Yes, clear this browser&apos;s copy
                </button>
                <button type="button" onClick={() => setConfirmingClear(false)} className="layernet-button px-3 py-1.5 text-xs">
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={stage.kind === "importing"} onClick={() => setConfirmingClear(true)} className="layernet-button px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">
              <Trash2 aria-hidden="true" className="size-4 text-[var(--danger)]" /> Clear this browser&apos;s copy
            </button>
          )}
        </div>
      ) : null}
      {clearMessage ? <p role="status" className="mt-3 text-sm text-[var(--text)]">{clearMessage}</p> : null}
    </Panel>
  );
}

"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Download, FileUp } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import { ErrorNotice } from "@/components/cases/CaseUi";
import { CSV_TEMPLATE, MAX_CSV_BYTES, MAX_CSV_ROWS, readTransactionCsv, type CsvResult } from "@/lib/csv/transactionCsv";
import { formatAmount } from "@/lib/currency";
import { uploadCsvRows, type UploadedRow } from "@/lib/records/csvUpload";
import { useRecordsMode } from "@/lib/records/RecordsMode";
import { savedRecordPlace } from "@/lib/records/recordsWording";
import { useWorkspaceContext } from "@/lib/records/useWorkspaceContext";

type ReadCsv = Extract<CsvResult, { ok: true }>;
type Finished = Awaited<ReturnType<typeof uploadCsvRows>> & { sent: number };

const PREVIEW_ROWS = 5;
const LIST_ROWS = 50;

const COLUMN_HELP: Array<[name: string, required: boolean, help: string]> = [
  ["transaction_id", true, "Your own ID. Each one is saved once."],
  ["date_time", true, "2026-01-15T09:30:00Z, or 2026-01-15 09:30 for your local time."],
  ["amount", true, "A plain number, such as 1250.50."],
  ["currency", true, "3-letter code. The risk model checks USD only."],
  ["type", true, "The risk model checks Purchase only."],
  ["account_id", false, "Needed for a risk score. Stored only in coded form."],
  ["channel", false, "The risk model checks Web, POS or empty."],
  ["location", false, "Kept for your investigation."],
  ["device_id", false, "Kept in coded form for your investigation."],
];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function outcomeText(row: UploadedRow): string {
  switch (row.status) {
    case "scored": return `${row.decision} (${row.score < 0.0005 ? "< 0.001" : row.score.toFixed(3)})`;
    case "unscored": return `Not scored: ${row.reasons.join(" ")}`;
    case "duplicate": return "Already saved. Not changed.";
    case "rejected": return `Not saved: ${row.reasons.join(" ")}`;
  }
}

const ORDER = (row: UploadedRow) =>
  row.status === "scored" ? { Block: 0, Review: 1, Clear: 5 }[row.decision] : { rejected: 2, unscored: 3, duplicate: 4 }[row.status];

function Result({ finished, onAgain }: { finished: Finished; onAgain: () => void }) {
  const { rows, error, sent, referencesDropped } = finished;
  const count = (test: (row: UploadedRow) => boolean) => rows.filter(test).length;
  const flagged = count((row) => row.status === "scored" && row.decision !== "Clear");
  const totals: Array<[string, number]> = [
    ["Block", count((row) => row.status === "scored" && row.decision === "Block")],
    ["Review", count((row) => row.status === "scored" && row.decision === "Review")],
    ["Clear", count((row) => row.status === "scored" && row.decision === "Clear")],
    ["Not scored", count((row) => row.status === "unscored")],
    ["Already saved", count((row) => row.status === "duplicate")],
    ["Not saved", count((row) => row.status === "rejected")],
  ];
  const ordered = [...rows].sort((a, b) => ORDER(a) - ORDER(b) || a.line - b.line);
  return (
    <Panel title="Upload result" className="ln-enter" bodyClassName="space-y-4 p-4 sm:p-5">
      {error ? (
        <ErrorNotice>
          {error} {rows.length} of {plural(sent, "row")} finished. You can upload the same file again: saved transactions are skipped.
        </ErrorNotice>
      ) : (
        <p role="status" className="text-sm font-semibold text-[var(--success-text)]">{plural(rows.length, "row")} finished.</p>
      )}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {totals.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-[var(--surface-strong)] px-3 py-2">
            <dt className="text-xs text-[var(--muted-text)]">{label}</dt>
            <dd className="ln-data text-lg font-semibold text-[var(--text)]">{value}</dd>
          </div>
        ))}
      </dl>
      {referencesDropped > 0 ? (
        <p role="note" className="rounded-lg bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--warning-text)]">
          Account or device IDs were not stored because this server is not set up to code them. Without them the risk model cannot score.
        </p>
      ) : null}
      {ordered.length > 0 ? (
        <ul aria-label="Uploaded rows" className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
          {ordered.slice(0, LIST_ROWS).map((row) => (
            <li key={row.line} className="px-3 py-2 text-sm text-[var(--text)]">
              <span className="ln-data font-medium break-all">{row.sourceTransactionId ?? `Line ${row.line}`}</span>
              <span className="text-[var(--muted-text)]"> · {outcomeText(row)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {ordered.length > LIST_ROWS ? (
        <p className="text-xs text-[var(--muted-text)]">Showing the {LIST_ROWS} most important of {ordered.length} rows. Saved rows are in History.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link href={flagged > 0 ? "/review-queue" : "/history"} className="layernet-button layernet-button--primary px-4 py-2 text-sm">
          {flagged > 0 ? `Review ${plural(flagged, "flagged transaction")}` : "Open History"}
        </Link>
        <button type="button" onClick={onAgain} className="layernet-button px-4 py-2 text-sm">Upload another file</button>
      </div>
    </Panel>
  );
}

function Preview({ csv, busy, done, onUpload, onCancel }: { csv: ReadCsv; busy: boolean; done: number; onUpload: () => void; onCancel: () => void }) {
  return (
    <Panel title="Check before saving" className="ln-enter" bodyClassName="space-y-4 p-4 sm:p-5">
      <p role="status" className="text-sm text-[var(--text)]">
        <strong>{plural(csv.rows.length, "row")} ready.</strong>{" "}
        {csv.problems.length > 0 ? `${plural(csv.problems.length, "row")} will be left out because of the problems below.` : "No problems found."}
      </p>
      {csv.localTimeRows > 0 ? (
        <p role="note" className="rounded-lg bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--warning-text)]">
          {plural(csv.localTimeRows, "row has", "rows have")} no time zone, so the time is read as your local time ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
        </p>
      ) : null}
      {csv.ignoredColumns.length > 0 ? (
        <p role="note" className="text-sm text-[var(--muted-text)]">Columns not used: {csv.ignoredColumns.join(", ")}.</p>
      ) : null}
      {csv.problems.length > 0 ? (
        <div>
          <h3 className="layernet-label mb-1.5">Rows with problems</h3>
          <ul aria-label="Rows with problems" className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]" tabIndex={0}>
            {csv.problems.slice(0, LIST_ROWS).map((problem) => (
              <li key={problem.line} className="px-3 py-2 text-sm text-[var(--text)]">
                <span className="font-medium">Line {problem.line}</span>
                {problem.sourceTransactionId ? <span className="ln-data break-all"> ({problem.sourceTransactionId})</span> : null}: {problem.messages.join(" ")}
              </li>
            ))}
          </ul>
          {csv.problems.length > LIST_ROWS ? <p className="mt-1 text-xs text-[var(--muted-text)]">And {csv.problems.length - LIST_ROWS} more.</p> : null}
        </div>
      ) : null}
      {csv.rows.length > 0 ? (
        <div>
          <h3 className="layernet-label mb-1.5">First rows, oldest first</h3>
          <ul aria-label="First rows" className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {csv.rows.slice(0, PREVIEW_ROWS).map(({ line, record }) => (
              <li key={line} className="px-3 py-2 text-sm text-[var(--text)]">
                <span className="ln-data font-medium break-all">{record.sourceTransactionId}</span>
                <span className="text-[var(--muted-text)]">
                  {" · "}{formatAmount(record.amount, record.currency)}{" · "}{record.type}{" · "}{new Date(record.eventTime).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onUpload} disabled={busy || csv.rows.length === 0} className="layernet-button layernet-button--primary px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? `Checking ${done} of ${csv.rows.length}…` : `Save and check ${plural(csv.rows.length, "row")}`}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="layernet-button px-4 py-2 text-sm">Choose another file</button>
      </div>
    </Panel>
  );
}

export default function Page() {
  const mode = useRecordsMode();
  const { context, error: contextError, can } = useWorkspaceContext();
  const [csv, setCsv] = useState<ReadCsv | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [finished, setFinished] = useState<Finished | null>(null);
  const uploading = useRef(false);
  const readId = useRef(0);

  // The server decides; this only avoids offering an upload it would refuse.
  const readOnly = mode === "server" && context !== null && !(can("transaction.create") && can("assessment.create"));

  const chooseFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the corrected file again is noticed
    if (!file) return;
    const id = (readId.current += 1);
    setFileError(null);
    setCsv(null);
    setFinished(null);
    if (file.size > MAX_CSV_BYTES) {
      setFileError("The file is larger than 1 MB. Split it into smaller files.");
      return;
    }
    let result: CsvResult;
    try {
      result = readTransactionCsv(await file.text());
    } catch {
      result = { ok: false, error: "The file could not be read. Try choosing it again." };
    }
    if (readId.current !== id) return;
    if (result.ok) setCsv(result);
    else setFileError(result.error);
  };

  const upload = async () => {
    if (!csv || uploading.current) return;
    uploading.current = true;
    setBusy(true);
    setDone(0);
    const outcome = await uploadCsvRows(mode, csv.rows, setDone);
    setFinished({ ...outcome, sent: csv.rows.length });
    setCsv(null);
    setBusy(false);
    uploading.current = false;
  };

  const startAgain = () => {
    setCsv(null);
    setFinished(null);
    setFileError(null);
  };

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Investigation"
        title="Upload CSV"
        subtitle={`Check many transactions at once. The risk model scores each row, and the rows are saved ${savedRecordPlace(mode)}.`}
      />
      {contextError ? <ErrorNotice>{contextError}</ErrorNotice> : null}
      {readOnly ? (
        <Panel>
          <p className="text-sm text-[var(--text)]">Your role can view transactions but not add them. Ask a workspace admin if you need to upload.</p>
        </Panel>
      ) : finished ? (
        <Result finished={finished} onAgain={startAgain} />
      ) : csv ? (
        <Preview csv={csv} busy={busy} done={done} onUpload={upload} onCancel={startAgain} />
      ) : (
        <Panel title="Choose a file" className="ln-enter" bodyClassName="space-y-4 p-4 sm:p-5">
          <div>
            <label htmlFor="csv-file" className="text-sm font-medium text-[var(--text)]">CSV file</label>
            <input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              onChange={chooseFile}
              aria-invalid={Boolean(fileError)}
              aria-describedby={fileError ? "hint-csv-file err-csv-file" : "hint-csv-file"}
              className="mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)]"
            />
            <p id="hint-csv-file" className="mt-1.5 text-xs text-[var(--muted-text)]">
              Up to {MAX_CSV_ROWS} transactions and 1 MB. Nothing is saved until you have seen the check.
            </p>
            {fileError ? <p id="err-csv-file" role="alert" className="mt-1.5 text-sm font-medium text-[var(--danger)]">{fileError}</p> : null}
          </div>
          <div>
            <h3 className="layernet-label mb-1.5">Columns</h3>
            <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
              {COLUMN_HELP.map(([name, required, help]) => (
                <li key={name} className="px-3 py-2 text-sm sm:grid sm:grid-cols-[14rem_1fr]">
                  <span><span className="ln-data font-medium text-[var(--text)]">{name}</span><span className="text-xs text-[var(--muted-text)]">{required ? " (required)" : " (optional)"}</span></span>
                  <span className="block text-[var(--muted-text)]">{help}</span>
                </li>
              ))}
            </ul>
          </div>
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(CSV_TEMPLATE)}`}
            download="layernet-template.csv"
            className="layernet-button inline-flex items-center gap-1.5 px-4 py-2 text-sm"
          >
            <Download aria-hidden="true" className="size-4" /> Download a template
          </a>
          <p className="flex items-center gap-1.5 text-xs text-[var(--muted-text)]">
            <FileUp aria-hidden="true" className="size-4 shrink-0" />
            Rows the risk model cannot check are saved as “Not scored” with the reason. They never get a made-up score.
          </p>
        </Panel>
      )}
    </section>
  );
}

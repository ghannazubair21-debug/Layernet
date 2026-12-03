"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, FileCheck2, FileUp, UploadCloud } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import { ApiError } from "@/lib/client/api";
import { uploadBatchFile } from "@/lib/client/batches";
import { INGESTION_FIELDS, MAX_BATCH_ROWS, MAX_UPLOAD_BYTES, detectFormat } from "@/lib/ingestion/spec";
import { cn } from "@/lib/utils";

const MB = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(bytes < 1024 * 1024 ? 2 : 1)} MB`;

export default function NewBatchPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  /** Client-side pre-checks only; the server repeats every check. */
  const choose = (candidate: File | null) => {
    setError("");
    setFile(null);
    if (!candidate) return;
    if (!detectFormat(candidate.name, null)) return setError("Choose a .csv or .json file.");
    if (candidate.size === 0) return setError("The file is empty.");
    if (candidate.size > MAX_UPLOAD_BYTES) return setError(`The file is ${MB(candidate.size)}; the limit is ${MB(MAX_UPLOAD_BYTES)}. Split it into smaller files.`);
    setFile(candidate);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("Choose a file to upload.");
      inputRef.current?.focus();
      return;
    }
    const format = detectFormat(file.name, null);
    if (!format) return;
    setBusy(true);
    setError("");
    try {
      const { batch } = await uploadBatchFile(file, format);
      router.push(`/batches/${batch.id}`);
    } catch (caught) {
      setBusy(false);
      setError(caught instanceof ApiError ? caught.message : "The file could not be uploaded. Try again.");
    }
  };

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Bulk ingestion"
        title="Upload transactions"
        subtitle="Validate a CSV or JSON file first. You will see a preview with every accepted and rejected row; nothing is saved or scored until you confirm."
        actions={
          <Link href="/batches" className="layernet-button px-4 py-2 text-sm">
            <ArrowLeft aria-hidden="true" className="size-4" /> All batches
          </Link>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Panel title="1 · Choose a file" subtitle={`CSV or JSON, up to ${MB(MAX_UPLOAD_BYTES)} and ${MAX_BATCH_ROWS.toLocaleString("en-US")} transactions.`}>
          <form onSubmit={submit} noValidate className="space-y-4">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                choose(event.dataTransfer.files[0] ?? null);
              }}
              className={cn(
                "flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
                dragging ? "border-[var(--primary)] bg-[var(--rose-tint)]" : "border-[var(--border)]",
                error ? "border-[var(--danger)]" : "",
              )}
            >
              <UploadCloud aria-hidden="true" className="size-8 text-[var(--primary)]" />
              <label htmlFor="batch-file" className="mt-3 cursor-pointer text-sm font-semibold text-[var(--text)]">
                Choose a file <span className="font-normal text-[var(--muted-text)]">or drop it here</span>
              </label>
              <input
                ref={inputRef}
                id="batch-file"
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={(event) => choose(event.target.files?.[0] ?? null)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "batch-file-error" : "batch-file-hint"}
                className="mt-3 block w-full max-w-xs text-sm text-[var(--muted-text)] file:mr-3 file:rounded-lg file:border-0 file:bg-[var(--rose-tint)] file:px-3 file:py-2 file:text-sm file:font-medium file:text-[var(--primary)]"
              />
              <p id="batch-file-hint" className="mt-2 text-xs text-[var(--muted-text)]">The file is read by this app&apos;s server only.</p>
            </div>

            {file ? (
              <p className="flex items-center gap-2 rounded-lg bg-[var(--surface-strong)] px-3 py-2 text-sm">
                <FileCheck2 aria-hidden="true" className="size-4 text-[var(--success-text)]" />
                <span className="truncate font-medium">{file.name}</span>
                <span className="ml-auto shrink-0 text-xs text-[var(--muted-text)]">{MB(file.size)}</span>
              </p>
            ) : null}
            {error ? (
              <p id="batch-file-error" role="alert" className="rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">{error}</p>
            ) : null}

            <button type="submit" disabled={busy} className="layernet-button layernet-button--primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60">
              <FileUp aria-hidden="true" className="size-4" /> {busy ? "Validating…" : "Validate and preview"}
            </button>
          </form>

          <div className="mt-6 border-t border-[var(--border)] pt-4">
            <p className="text-sm font-medium text-[var(--text)]">Templates</p>
            <p className="mt-1 text-xs text-[var(--muted-text)]">Empty templates with the exact column names. They contain no example rows.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href="/api/batches/template?format=csv" download className="layernet-button px-3 py-2 text-sm">
                <Download aria-hidden="true" className="size-4" /> CSV template
              </a>
              <a href="/api/batches/template?format=json" download className="layernet-button px-3 py-2 text-sm">
                <Download aria-hidden="true" className="size-4" /> JSON template
              </a>
            </div>
          </div>
        </Panel>

        <Panel title="Fields" subtitle="The same fields as a single transaction. Names are case-sensitive; unknown columns are refused." bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Transaction fields accepted in uploads</caption>
              <thead className="border-b border-[var(--border)]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-[var(--muted-text)]">Column</th>
                  <th scope="col" className="px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-[var(--muted-text)]">Rules</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {INGESTION_FIELDS.map((field) => (
                  <tr key={field.name}>
                    <th scope="row" className="px-4 py-2.5 text-left align-top font-normal">
                      <code className="ln-data text-[var(--text)]">{field.name}</code>
                      <span className={cn("ml-1.5 text-xs", field.required ? "text-[var(--primary)]" : "text-[var(--muted-text)]")}>{field.required ? "required" : "optional"}</span>
                    </th>
                    <td className="px-4 py-2.5 align-top text-[var(--muted-text)]">
                      {field.description} <span className="whitespace-nowrap">Format: <code className="ln-data">{field.example}</code></span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-2 border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--muted-text)]">
            <p>JSON: either an array of transaction objects or <code className="ln-data">{`{ "transactions": [ … ] }`}</code>. In JSON, <code className="ln-data">amount</code> must be a number.</p>
            <p>Scores, risk levels and decisions cannot be supplied: LayerNet calculates them on the server.</p>
          </div>
        </Panel>
      </div>

      <ScopeNote>
        After validation, each row is either accepted, rejected with its reasons, or marked as a duplicate (repeated in the file, or already saved).
        Rows of one account are processed in event-time order, so files do not need to be sorted.
      </ScopeNote>
    </section>
  );
}

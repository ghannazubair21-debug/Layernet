"use client";

import { useRef, useState } from "react";
import { RotateCcw, ScanSearch } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScoreIndicator from "@/components/ScoreIndicator";
import AssessmentDetails, { UnavailableNotice } from "@/components/AssessmentDetails";
import RiskBadge from "@/components/RiskBadge";
import { RISK_FOR_DECISION } from "@/lib/assessmentView";
import { DuplicateTransactionError, RecordsApiError } from "@/lib/records/serverRecords";
import { useTransactionStore } from "@/lib/records/transactionStore";
import { DEFAULT_CURRENCY, SELECTABLE_CURRENCIES, type SelectableCurrency } from "@/lib/currency";
import type { RecordedAnalysis, TransactionRecord } from "@/lib/types";

function currentLocalDateTimeInput() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** DOM ids of the validated inputs, keyed by validation error key. */
const FIELD_IDS = { id: "tx-id", amount: "tx-amount", location: "tx-location", timestamp: "tx-timestamp" } as const;

const inputClass =
  "mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] transition-colors placeholder:text-[var(--muted-text)] hover:border-[var(--rose-soft)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20";

function Field({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-[var(--text)]">
          {label}
        </label>
        {required ? (
          <span aria-hidden="true" className="text-sm text-[var(--primary)]">*</span>
        ) : null}
      </div>
      {children}
      {hint ? (
        <p id={`hint-${id}`} className="mt-1.5 text-xs text-[var(--muted-text)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`err-${id}`} className="mt-1.5 text-xs font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function Page() {
  const store = useTransactionStore();
  const [id, setId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState<number | "">("");
  const [currency, setCurrency] = useState<SelectableCurrency>(DEFAULT_CURRENCY);
  const [resultCurrency, setResultCurrency] = useState<SelectableCurrency>(DEFAULT_CURRENCY);
  const [type, setType] = useState("Purchase");
  const [location, setLocation] = useState("");
  const [channel, setChannel] = useState("Web");
  const [deviceId, setDeviceId] = useState("");
  const [timestamp, setTimestamp] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RecordedAnalysis | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveMessage, setSaveMessage] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [notices, setNotices] = useState<string[]>([]);
  const submissionGuardRef = useRef(false);
  const resultRef = useRef<HTMLDivElement>(null);

  function validate() {
    const e: Record<string, string> = {};
    if (!id.trim()) e.id = "Transaction ID is required";
    if (amount === "" || !Number.isFinite(amount) || amount <= 0) e.amount = "Amount must be a finite number greater than 0";
    if (!location.trim()) e.location = "Location is required";
    if (!timestamp || !Number.isFinite(new Date(timestamp).getTime())) e.timestamp = "Enter a valid timestamp";
    return e;
  }

  const handleSubmit = async (ev?: React.FormEvent) => {
    ev?.preventDefault();

    if (submissionGuardRef.current) return;

    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      // Move keyboard/screen-reader focus to the first invalid field, in form order.
      const firstInvalid = (["id", "amount", "location", "timestamp"] as const).find((key) => e[key]);
      if (firstInvalid) document.getElementById(FIELD_IDS[firstInvalid])?.focus();
      return;
    }

    submissionGuardRef.current = true;
    setLoading(true);
    setSubmitError("");
    setSaveMessage("");
    setNotices([]);
    try {
      const payload: TransactionRecord = {
        transactionId: id.trim(),
        ...(accountId.trim() ? { accountId: accountId.trim() } : {}),
        amount: Number(amount),
        currency,
        type,
        location: location.trim(),
        channel,
        ...(deviceId.trim() ? { deviceId: deviceId.trim() } : {}),
        timestamp: new Date(timestamp).toISOString(),
      };
      const saved = await store.analyzeAndSave(payload);
      setResultCurrency(currency);
      setResult(saved.analysis);
      setNotices(saved.notices);
      setSaveMessage(
        store.mode === "server"
          ? saved.analysis.assessment
            ? "Transaction scored by the model on the server and saved to your workspace."
            : "Transaction saved to your workspace without a model score (see why above)."
          : "Transaction saved to this browser's History.",
      );
      window.requestAnimationFrame(() => {
        const node = resultRef.current;
        if (node && typeof node.scrollIntoView === "function") {
          node.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    } catch (error) {
      if (error instanceof DuplicateTransactionError) {
        setErrors({ id: "This transaction ID is already saved in this workspace. Saved records are never overwritten." });
        document.getElementById(FIELD_IDS.id)?.focus();
      } else if (error instanceof RecordsApiError) {
        setSubmitError(error.message);
      } else {
        setSubmitError(
          store.mode === "server"
            ? "The transaction could not be saved. Check your connection and try again."
            : "Analysis could not be saved. Check the transaction details and available browser storage, then try again.",
        );
      }
    } finally {
      submissionGuardRef.current = false;
      setLoading(false);
    }
  };

  const handleReset = () => {
    submissionGuardRef.current = false;
    setId("");
    setAccountId("");
    setAmount("");
    setCurrency(DEFAULT_CURRENCY);
    setType("Purchase");
    setLocation("");
    setChannel("Web");
    setDeviceId("");
    setTimestamp(currentLocalDateTimeInput());
    setErrors({});
    setResult(null);
    setSaveMessage("");
    setSubmitError("");
    setNotices([]);
    setLoading(false);
  };

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Investigation"
        title="Transaction Analysis"
        subtitle="Score a transaction with the trained account-history Transformer and review the model's own evidence."
      />

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Form workbench */}
        <Panel title="Transaction details" className="ln-enter lg:col-span-5">
          <form onSubmit={handleSubmit} className="space-y-6" noValidate>
            <fieldset className="space-y-4">
              <legend className="layernet-label mb-1">Identity</legend>
              <Field id="tx-id" label="Transaction ID" required error={errors.id}>
                <input
                  id="tx-id"
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                  aria-required="true"
                  aria-invalid={Boolean(errors.id)}
                  aria-describedby={errors.id ? "err-tx-id" : undefined}
                  placeholder="TX-0001"
                  className={inputClass}
                />
              </Field>

              <Field
                id="tx-account"
                label="Account / User ID (optional)"
                hint="The model reads up to 32 earlier transactions of this account (stored only as a pseudonym). Required for a model score."
              >
                <input
                  id="tx-account"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  aria-describedby="hint-tx-account"
                  placeholder="C123456789"
                  className={inputClass}
                />
              </Field>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="layernet-label mb-1">Transaction</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="tx-amount" label="Amount" required error={errors.amount}>
                  <input
                    id="tx-amount"
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value === "" ? "" : Number(e.target.value))}
                    aria-required="true"
                    aria-invalid={Boolean(errors.amount)}
                    aria-describedby={errors.amount ? "err-tx-amount" : undefined}
                    placeholder="0.00"
                    min="0"
                    step="0.01"
                    className={`${inputClass} ln-data`}
                  />
                </Field>

                <Field
                  id="tx-currency"
                  label="Currency"
                  hint="Stored with the amount; never converted. The current model scores USD Purchase transactions on the Web or POS channel only."
                >
                  <select
                    id="tx-currency"
                    value={currency}
                    onChange={(e) => {
                      const next = e.target.value;
                      if ((SELECTABLE_CURRENCIES as readonly string[]).includes(next)) setCurrency(next as SelectableCurrency);
                    }}
                    aria-describedby="hint-tx-currency"
                    className={inputClass}
                  >
                    {SELECTABLE_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field id="tx-type" label="Transaction Type">
                  <select id="tx-type" value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
                    <option>Purchase</option>
                    <option>Refund</option>
                    <option>Withdrawal</option>
                  </select>
                </Field>
              </div>

              <Field id="tx-location" label="Location" required error={errors.location}>
                <input
                  id="tx-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  aria-required="true"
                  aria-invalid={Boolean(errors.location)}
                  aria-describedby={errors.location ? "err-tx-location" : undefined}
                  placeholder="City, Country"
                  className={inputClass}
                />
              </Field>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="layernet-label mb-1">Context</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="tx-channel" label="Channel">
                  <select id="tx-channel" value={channel} onChange={(e) => setChannel(e.target.value)} className={inputClass}>
                    <option>Web</option>
                    <option>Mobile</option>
                    <option>POS</option>
                  </select>
                </Field>

                <Field id="tx-device" label="Device ID (optional)">
                  <input
                    id="tx-device"
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    placeholder="D-0001"
                    className={inputClass}
                  />
                </Field>
              </div>

              <Field
                id="tx-timestamp"
                label="Timestamp"
                required
                hint="On first focus, this defaults to your current local time."
                error={errors.timestamp}
              >
                <input
                  id="tx-timestamp"
                  type="datetime-local"
                  value={timestamp}
                  onFocus={() => {
                    if (!timestamp) setTimestamp(currentLocalDateTimeInput());
                  }}
                  onChange={(e) => setTimestamp(e.target.value)}
                  aria-required="true"
                  aria-invalid={Boolean(errors.timestamp)}
                  aria-describedby={errors.timestamp ? "hint-tx-timestamp err-tx-timestamp" : "hint-tx-timestamp"}
                  className={`${inputClass} ln-data`}
                />
              </Field>
            </fieldset>

            <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-4">
              <button disabled={loading} type="submit" className="layernet-button layernet-button--primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60">
                <ScanSearch aria-hidden="true" className="size-4" />
                {loading ? "Analyzing..." : "Analyze Transaction"}
              </button>
              <button type="button" onClick={handleReset} className="layernet-button px-4 py-2.5 text-sm">
                <RotateCcw aria-hidden="true" className="size-4" /> Reset
              </button>
            </div>
          </form>
        </Panel>

        {/* Result dossier */}
        <div ref={resultRef} className="lg:col-span-7">
          <Panel title="Assessment dossier" className="ln-enter">
            {result ? (
              result.assessment ? (
                <div className="space-y-5">
                  <div className="flex flex-col items-center gap-5 rounded-lg bg-[var(--surface-strong)] p-5 sm:flex-row sm:items-center">
                    <ScoreIndicator assessment={result.assessment} size={170} />
                    <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                      <p className="flex items-center justify-center gap-2 text-lg font-semibold text-[var(--text)] sm:justify-start">
                        Risk: <RiskBadge risk={RISK_FOR_DECISION[result.assessment.decision]} />
                      </p>
                      <p className="text-sm text-[var(--text)]">
                        Decision:{" "}
                        <strong
                          className={
                            result.assessment.decision === "Block"
                              ? "text-[var(--danger)]"
                              : result.assessment.decision === "Review"
                                ? "text-[var(--warning-text)]"
                                : "text-[var(--success-text)]"
                          }
                        >
                          {result.assessment.decision}
                        </strong>
                      </p>
                      <p className="ln-data text-xs text-[var(--muted-text)]">Transaction {result.transactionId}</p>
                    </div>
                  </div>
                  <AssessmentDetails assessment={result.assessment} currency={resultCurrency} />
                </div>
              ) : (
                <UnavailableNotice unavailable={result.unavailable} />
              )
            ) : (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <span className="flex size-14 items-center justify-center rounded-full bg-[var(--rose-tint)] text-[var(--primary)]">
                  <ScanSearch aria-hidden="true" className="size-7" />
                </span>
                <p className="mt-4 max-w-sm text-sm text-[var(--muted-text)]">
                  Fill the form and click Analyze to score the transaction with the trained model and see its evidence.
                </p>
              </div>
            )}
            {saveMessage ? (
              <p role="status" className="mt-4 text-sm font-semibold text-[var(--success-text)]">{saveMessage}</p>
            ) : null}
            {notices.length > 0 ? (
              <ul role="status" className="mt-2 space-y-1 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--text)]">
                {notices.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            ) : null}
            {submitError ? (
              <p role="alert" className="mt-4 rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">
                {submitError}
              </p>
            ) : null}
          </Panel>
        </div>
      </div>
    </section>
  );
}

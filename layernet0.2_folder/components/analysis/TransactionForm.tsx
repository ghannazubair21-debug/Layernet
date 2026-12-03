"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, ScanSearch, Wand2 } from "lucide-react";
import { ApiError, apiRequest } from "@/lib/client/api";
import type { TransactionDetail } from "@/lib/client/types";
import { DEFAULT_CURRENCY, SELECTABLE_CURRENCIES, type SelectableCurrency } from "@/lib/currency";
import { fieldErrors } from "@/lib/validation/fieldErrors";
import { CHANNELS, TRANSACTION_TYPES, TransactionInputSchema } from "@/lib/validation/transaction";

/** Saved-notice hand-off from this form to the result page (cleared after it is shown). */
export const NOTICE_STORAGE_PREFIX = "layernet-notices:";

const inputClass =
  "mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] transition-colors placeholder:text-[var(--muted-text)] hover:border-[var(--rose-soft)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]";

/** Field order for moving focus to the first invalid input. */
const FIELD_ORDER = ["sourceTransactionId", "amount", "currency", "type", "channel", "location", "eventTime", "accountRef", "deviceRef"] as const;
type FieldKey = (typeof FIELD_ORDER)[number];
const fieldId = (key: FieldKey) => `tx-${key}`;

function currentLocalDateTimeInput(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function suggestedTransactionId(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const random = crypto.getRandomValues(new Uint16Array(1))[0].toString(16).toUpperCase().padStart(4, "0");
  return `TX-${date}-${random}`;
}

function Field({ id, label, required, hint, error, children }: { id: string; label: string; required?: boolean; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-[var(--text)]">
        {label}
        {required ? <span aria-hidden="true" className="text-[var(--primary)]"> *</span> : <span className="text-[var(--muted-text)]"> (optional)</span>}
      </label>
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

export default function TransactionForm() {
  const router = useRouter();
  const [sourceTransactionId, setSourceTransactionId] = useState("");
  const [accountRef, setAccountRef] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<SelectableCurrency>(DEFAULT_CURRENCY);
  const [type, setType] = useState<(typeof TRANSACTION_TYPES)[number]>("Purchase");
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]>("Web");
  const [location, setLocation] = useState("");
  const [deviceRef, setDeviceRef] = useState("");
  const [eventTime, setEventTime] = useState("");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);

  const describedBy = (key: FieldKey, hasHint = false) =>
    [hasHint ? `hint-${fieldId(key)}` : "", errors[key] ? `err-${fieldId(key)}` : ""].filter(Boolean).join(" ") || undefined;

  const focusFirst = (found: Partial<Record<FieldKey, string>>) => {
    const first = FIELD_ORDER.find((key) => found[key]);
    if (first) document.getElementById(fieldId(first))?.focus();
  };

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (guard.current) return;
    setFormError("");

    const localTime = eventTime ? new Date(eventTime) : null;
    const candidate = {
      sourceTransactionId,
      eventTime: localTime && Number.isFinite(localTime.getTime()) ? localTime.toISOString() : "",
      amount: amount.trim() === "" ? undefined : Number(amount),
      currency,
      type,
      channel,
      location,
      accountRef,
      deviceRef,
    };
    // Immediate feedback with the same schema the server enforces; the server validates again.
    const parsed = TransactionInputSchema.safeParse(candidate);
    if (!parsed.success) {
      const found = fieldErrors(parsed.error) as Partial<Record<FieldKey, string>>;
      if (!eventTime) found.eventTime = "Timestamp is required.";
      setErrors(found);
      focusFirst(found);
      return;
    }
    setErrors({});
    guard.current = true;
    setBusy(true);
    try {
      const saved = await apiRequest<TransactionDetail>("/api/transactions", { method: "POST", body: candidate });
      if (saved.notices?.length) sessionStorage.setItem(`${NOTICE_STORAGE_PREFIX}${saved.transaction.id}`, JSON.stringify(saved.notices));
      router.push(`/transactions/${saved.transaction.id}?saved=1`);
    } catch (error) {
      guard.current = false;
      setBusy(false);
      if (error instanceof ApiError) {
        const found = Object.fromEntries(
          error.issues.filter((issue) => FIELD_ORDER.includes(issue.path as FieldKey)).map((issue) => [issue.path, issue.message]),
        ) as Partial<Record<FieldKey, string>>;
        setErrors(found);
        setFormError(error.message);
        focusFirst(found);
      } else {
        setFormError("The transaction could not be submitted. Try again.");
      }
    }
  }

  function onReset() {
    setSourceTransactionId("");
    setAccountRef("");
    setAmount("");
    setCurrency(DEFAULT_CURRENCY);
    setType("Purchase");
    setChannel("Web");
    setLocation("");
    setDeviceRef("");
    setEventTime("");
    setErrors({});
    setFormError("");
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6" aria-describedby="form-required-note">
      <p id="form-required-note" className="text-xs text-[var(--muted-text)]">
        Fields marked <span className="text-[var(--primary)]">*</span> are required.
      </p>

      <fieldset className="space-y-4">
        <legend className="layernet-label mb-1">Identity</legend>
        <Field id={fieldId("sourceTransactionId")} label="Transaction ID" required error={errors.sourceTransactionId} hint="Must be unique among your saved transactions.">
          <div className="flex gap-2">
            <input
              id={fieldId("sourceTransactionId")}
              value={sourceTransactionId}
              onChange={(e) => setSourceTransactionId(e.target.value)}
              aria-required="true"
              aria-invalid={Boolean(errors.sourceTransactionId)}
              aria-describedby={describedBy("sourceTransactionId", true)}
              placeholder="TX-0001"
              autoComplete="off"
              className={`${inputClass} ln-data`}
            />
            <button
              type="button"
              onClick={() => setSourceTransactionId(suggestedTransactionId())}
              className="layernet-button mt-1.5 shrink-0 px-3 text-xs"
              title="Fill in a new unique-looking transaction ID"
            >
              <Wand2 aria-hidden="true" className="size-3.5" /> Generate
            </button>
          </div>
        </Field>
        <Field
          id={fieldId("accountRef")}
          label="Account / customer ID"
          error={errors.accountRef}
          hint="Used only to compare with your earlier transactions for the same account (behavioural context). Stored as a keyed pseudonym, never in plain text."
        >
          <input
            id={fieldId("accountRef")}
            value={accountRef}
            onChange={(e) => setAccountRef(e.target.value)}
            aria-invalid={Boolean(errors.accountRef)}
            aria-describedby={describedBy("accountRef", true)}
            placeholder="C123456789"
            autoComplete="off"
            className={inputClass}
          />
        </Field>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="layernet-label mb-1">Transaction</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={fieldId("amount")} label="Amount" required error={errors.amount}>
            <input
              id={fieldId("amount")}
              type="number"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-required="true"
              aria-invalid={Boolean(errors.amount)}
              aria-describedby={describedBy("amount")}
              placeholder="0.00"
              min="0"
              step="0.01"
              className={`${inputClass} ln-data`}
            />
          </Field>
          <Field id={fieldId("currency")} label="Currency" required error={errors.currency} hint="Stored with the amount. No exchange-rate conversion is applied.">
            <select
              id={fieldId("currency")}
              value={currency}
              onChange={(e) => {
                const next = e.target.value;
                if ((SELECTABLE_CURRENCIES as readonly string[]).includes(next)) setCurrency(next as SelectableCurrency);
              }}
              aria-describedby={describedBy("currency", true)}
              className={inputClass}
            >
              {SELECTABLE_CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </Field>
          <Field id={fieldId("type")} label="Transaction type" required error={errors.type}>
            <select id={fieldId("type")} value={type} onChange={(e) => setType(e.target.value as typeof type)} className={inputClass}>
              {TRANSACTION_TYPES.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <Field id={fieldId("channel")} label="Channel" required error={errors.channel}>
            <select id={fieldId("channel")} value={channel} onChange={(e) => setChannel(e.target.value as typeof channel)} className={inputClass}>
              {CHANNELS.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field id={fieldId("location")} label="Location" required error={errors.location} hint="Recorded with the transaction; the rules baseline does not score location.">
          <input
            id={fieldId("location")}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            aria-required="true"
            aria-invalid={Boolean(errors.location)}
            aria-describedby={describedBy("location", true)}
            placeholder="Lahore, PK"
            className={inputClass}
          />
        </Field>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="layernet-label mb-1">Context</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={fieldId("eventTime")} label="Timestamp" required error={errors.eventTime} hint="Your local time; stored and scored in UTC.">
            <div className="flex gap-2">
              <input
                id={fieldId("eventTime")}
                type="datetime-local"
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
                aria-required="true"
                aria-invalid={Boolean(errors.eventTime)}
                aria-describedby={describedBy("eventTime", true)}
                className={`${inputClass} ln-data`}
              />
              <button type="button" onClick={() => setEventTime(currentLocalDateTimeInput())} className="layernet-button mt-1.5 shrink-0 px-3 text-xs">
                Now
              </button>
            </div>
          </Field>
          <Field id={fieldId("deviceRef")} label="Device ID" error={errors.deviceRef} hint="Stored as a keyed pseudonym.">
            <input
              id={fieldId("deviceRef")}
              value={deviceRef}
              onChange={(e) => setDeviceRef(e.target.value)}
              aria-invalid={Boolean(errors.deviceRef)}
              aria-describedby={describedBy("deviceRef", true)}
              placeholder="D-0001"
              autoComplete="off"
              className={inputClass}
            />
          </Field>
        </div>
      </fieldset>

      {formError ? (
        <p role="alert" className="rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {formError}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-4">
        <button type="submit" disabled={busy} className="layernet-button layernet-button--primary px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60">
          <ScanSearch aria-hidden="true" className="size-4" />
          {busy ? "Analysing and saving…" : "Analyze and save"}
        </button>
        <button type="button" onClick={onReset} disabled={busy} className="layernet-button px-4 py-2.5 text-sm">
          <RotateCcw aria-hidden="true" className="size-4" /> Reset form
        </button>
      </div>
    </form>
  );
}

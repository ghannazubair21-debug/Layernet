"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Plus, ShieldOff } from "lucide-react";
import EmptyState from "@/components/EmptyState";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import { SkeletonRows } from "@/components/LoadingSkeleton";
import { ApiError, apiRequest } from "@/lib/client/api";
import type { ApiKeyView } from "@/lib/client/batches";
import { useApi } from "@/lib/client/useApi";
import { formatUtc } from "@/lib/format";
import { cn } from "@/lib/utils";

type Scope = "ingest:write" | "ingest:read";
const SCOPES: { value: Scope; label: string; hint: string }[] = [
  { value: "ingest:write", label: "Submit batches", hint: "POST /api/v1/batches" },
  { value: "ingest:read", label: "Read batch status and rows", hint: "GET /api/v1/batches/{id}" },
];

const control =
  "mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]";

function CreateKeyForm({ onCreated }: { onCreated: (key: string, view: ApiKeyView) => void }) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["ingest:write", "ingest:read"]);
  const [expiresInDays, setExpiresInDays] = useState<30 | 90 | 365>(90);
  const [errors, setErrors] = useState<{ name?: string; scopes?: string }>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    if (!name.trim()) found.name = "Name is required.";
    else if (name.trim().length > 80) found.name = "Name must be at most 80 characters.";
    if (scopes.length === 0) found.scopes = "Choose at least one permission.";
    setErrors(found);
    if (Object.keys(found).length > 0) {
      document.getElementById(found.name ? "key-name" : "key-scope-ingest:write")?.focus();
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      const created = await apiRequest<{ key: string; apiKey: ApiKeyView }>("/api/api-keys", { method: "POST", body: { name: name.trim(), scopes, expiresInDays } });
      setName("");
      onCreated(created.key, created.apiKey);
    } catch (caught) {
      setFormError(caught instanceof ApiError ? caught.message : "The key could not be created.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div>
        <label htmlFor="key-name" className="text-sm font-medium">Name <span aria-hidden="true" className="text-[var(--primary)]">*</span></label>
        <input
          id="key-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
          placeholder="e.g. Core banking export"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? "key-name-error" : undefined}
          className={control}
        />
        {errors.name ? <p id="key-name-error" className="mt-1 text-xs text-[var(--danger-text)]">{errors.name}</p> : null}
      </div>
      <fieldset aria-describedby={errors.scopes ? "key-scope-error" : undefined}>
        <legend className="text-sm font-medium">Permissions</legend>
        <div className="mt-1.5 space-y-2">
          {SCOPES.map((scope) => (
            <label key={scope.value} htmlFor={`key-scope-${scope.value}`} className="flex items-start gap-2 text-sm">
              <input
                id={`key-scope-${scope.value}`}
                type="checkbox"
                checked={scopes.includes(scope.value)}
                onChange={(event) => setScopes((current) => (event.target.checked ? [...current, scope.value] : current.filter((value) => value !== scope.value)))}
                aria-invalid={Boolean(errors.scopes)}
                className="mt-0.5 size-4 accent-[var(--primary)]"
              />
              <span>
                {scope.label} <code className="ln-data ml-1 text-xs text-[var(--muted-text)]">{scope.hint}</code>
              </span>
            </label>
          ))}
        </div>
        {errors.scopes ? <p id="key-scope-error" className="mt-1 text-xs text-[var(--danger-text)]">{errors.scopes}</p> : null}
      </fieldset>
      <div>
        <label htmlFor="key-expiry" className="text-sm font-medium">Expires after</label>
        <select id="key-expiry" value={expiresInDays} onChange={(event) => setExpiresInDays(Number(event.target.value) as 30 | 90 | 365)} className={control}>
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={365}>365 days</option>
        </select>
      </div>
      {formError ? <p role="alert" className="rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">{formError}</p> : null}
      <button type="submit" disabled={busy} className="layernet-button layernet-button--primary px-5 py-2.5 text-sm disabled:opacity-60">
        <Plus aria-hidden="true" className="size-4" /> {busy ? "Creating…" : "Create API key"}
      </button>
    </form>
  );
}

function NewKeyNotice({ secret, onDismiss }: { secret: string; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="rounded-xl border border-[var(--warning)] bg-[var(--warning-tint)] p-4">
      <p className="text-sm font-semibold text-[var(--warning-text)]">Copy this key now. It will not be shown again.</p>
      <p className="mt-1 text-xs text-[var(--warning-text)]">LayerNet stores only a hash of it. Keep it in your other system&apos;s secret store, never in browser code or a repository.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="ln-data block min-w-0 flex-1 break-all rounded-lg bg-[var(--surface)] px-3 py-2 text-xs">{secret}</code>
        <button
          type="button"
          className="layernet-button px-3 py-2 text-sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? <Check aria-hidden="true" className="size-4" /> : <Copy aria-hidden="true" className="size-4" />} {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" onClick={onDismiss} className="layernet-button px-3 py-2 text-sm">I have stored it</button>
      </div>
    </div>
  );
}

function KeyRow({ apiKey, onRevoked }: { apiKey: ApiKeyView; onRevoked: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const revoke = async () => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/api-keys/${apiKey.id}/revoke`, { method: "POST" });
      onRevoked();
    } catch (caught) {
      setBusy(false);
      setError(caught instanceof ApiError ? caught.message : "The key could not be revoked.");
    }
  };
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {apiKey.name}
          <span className={cn("layernet-status !py-0.5 !text-xs", apiKey.state === "active" ? "layernet-status--success" : apiKey.state === "revoked" ? "layernet-status--danger" : "layernet-status--neutral")}>
            {apiKey.state === "active" ? "Active" : apiKey.state === "revoked" ? "Revoked" : "Expired"}
          </span>
        </p>
        <p className="ln-data mt-0.5 text-xs text-[var(--muted-text)]">
          {apiKey.prefix}_… · {apiKey.scopes.join(", ")} · created {formatUtc(apiKey.createdAt)} · expires {formatUtc(apiKey.expiresAt)}
          {apiKey.lastUsedAt ? ` · last used ${formatUtc(apiKey.lastUsedAt)}` : " · never used"}
        </p>
        {error ? <p role="alert" className="mt-1 text-xs text-[var(--danger-text)]">{error}</p> : null}
      </div>
      {apiKey.state === "active" ? (
        confirming ? (
          <span className="flex shrink-0 gap-2">
            <button type="button" onClick={revoke} disabled={busy} className="layernet-button px-3 py-1.5 text-sm text-[var(--danger-text)]">
              <ShieldOff aria-hidden="true" className="size-4" /> {busy ? "Revoking…" : "Yes, revoke"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="layernet-button px-3 py-1.5 text-sm">Cancel</button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className="layernet-button shrink-0 px-3 py-1.5 text-sm" aria-label={`Revoke ${apiKey.name}`}>
            <ShieldOff aria-hidden="true" className="size-4" /> Revoke
          </button>
        )
      ) : null}
    </li>
  );
}

const EXAMPLE = `$headers = @{
  Authorization     = "Bearer $env:LAYERNET_API_KEY"
  "Idempotency-Key" = "erp-export-2026-12-03-001"
}
$body = @{ transactions = @(
  @{ sourceTransactionId = "TX-1001"; eventTime = "2026-12-03T09:30:00+05:00"; amount = 2500.5
     currency = "PKR"; type = "Purchase"; channel = "Web"; location = "Lahore, PK"; accountRef = "ACC-1" }
) } | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3040/api/v1/batches" -Headers $headers -ContentType "application/json" -Body $body`;

export default function IntegrationsPage() {
  const keys = useApi<{ items: ApiKeyView[] }>("/api/api-keys");
  const [secret, setSecret] = useState<string | null>(null);

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Integrations"
        title="API access"
        subtitle="Let another system submit transactions automatically. Each key belongs to your account: batches it submits are yours, and it can never read another account's data."
      />

      {secret ? <NewKeyNotice secret={secret} onDismiss={() => setSecret(null)} /> : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Panel title="Create a key" subtitle="Keys always expire and can be revoked at any time.">
          <CreateKeyForm
            onCreated={(key) => {
              setSecret(key);
              keys.retry();
            }}
          />
        </Panel>
        <Panel title="Your keys" subtitle="Only the public prefix of each key is shown." bodyClassName="p-0">
          {keys.status === "loading" ? (
            <div className="p-4"><SkeletonRows rows={3} /></div>
          ) : keys.status === "error" ? (
            <ErrorState message={keys.error.message} onRetry={keys.retry} />
          ) : keys.data.items.length === 0 ? (
            <EmptyState icon={KeyRound} title="No API keys" subtitle="Create a key to connect another system." />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {keys.data.items.map((apiKey) => <KeyRow key={apiKey.id} apiKey={apiKey} onRevoked={keys.retry} />)}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="How to call the API">
        <div className="space-y-3 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-[var(--muted-text)]">
            <li><code className="ln-data">POST /api/v1/batches</code>: up to 10,000 transactions as <code className="ln-data">{`{ "transactions": [ … ] }`}</code> (same fields as the upload template). Requires <code className="ln-data">Idempotency-Key</code>; retrying with the same key and body returns the same batch. Answers 202 with the batch and any rejected rows.</li>
            <li><code className="ln-data">GET /api/v1/batches/{"{id}"}</code>: status, counts, progress and risk counts.</li>
            <li><code className="ln-data">GET /api/v1/batches/{"{id}"}/rows?status=failed</code>: per-row outcome, reasons and server-calculated scores.</li>
            <li>Errors: <code className="ln-data">{`{ "error": { "code", "message" } }`}</code> with 401 (key missing, wrong, revoked or expired), 403 (permission), 409 (Idempotency-Key reused with another body), 413, 422, 429 (rate limit, with Retry-After).</li>
          </ul>
          <p className="font-medium">Example (PowerShell)</p>
          <pre className="ln-data overflow-x-auto rounded-lg bg-[var(--surface-strong)] p-3 text-xs leading-relaxed"><code>{EXAMPLE}</code></pre>
        </div>
      </Panel>

      <ScopeNote>
        API batches are queued immediately (no preview), validated with exactly the same rules as uploads, and scored on the server. Any score in the request is refused.
      </ScopeNote>
    </section>
  );
}

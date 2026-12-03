# Bulk transaction ingestion and batch fraud analysis

Branch `feat/fyp1-bulk-ingestion`, cut from `fyp-40-percent-demo`. This document
covers what was added to the FYP-I prototype in this folder: the design, the API,
the database changes, the security model, the measured performance and how to run
it. Everything here runs locally with no paid service.

**Scope note.** The brief asked for workspaces and roles. This prototype has
per-user accounts only, so **owner isolation** (every record belongs to the user
who created it) stands in for workspace isolation, and **API-key scopes** stand in
for roles. Multi-user workspaces are outside the FYP-I 40% scope.

## 1. Architecture

```mermaid
flowchart LR
  subgraph Clients
    UI["Browser UI<br/>/batches, /batches/new, /batches/[id],<br/>/suspicious, /integrations"]
    EXT["External system<br/>Authorization: Bearer lnk_…"]
  end
  subgraph "Next.js server (this folder)"
    PX["proxy.ts<br/>session gate (UI + /api/*)<br/>/api/v1/* passes to key auth"]
    UP["POST /api/batches<br/>parse · validate · dedupe · stage"]
    V1["POST /api/v1/batches<br/>key auth · scope · rate limit · Idempotency-Key"]
    CF["POST /api/batches/{id}/confirm"]
    SCH["scheduler: after() → runBatch"]
    ENG["engine.ts<br/>lease · 250-row chunks · event-time order<br/>prepareTransaction (rules v1.1)"]
    RD["GET status / rows / priority queue<br/>(resumes a stalled batch)"]
  end
  subgraph "PostgreSQL (PGlite locally, Neon when hosted)"
    B[(ingestion_batches)]
    R[(ingestion_rows)]
    F[(transaction_facts)]
    A[(risk_assessments)]
    AU[(audit_events)]
    K[(api_keys)]
    RL[(rate_limit_windows)]
  end
  UI --> PX --> UP --> B & R
  UI --> CF --> SCH --> ENG
  EXT --> V1 --> B & R
  V1 --> SCH
  ENG --> R & F & A & AU
  UI --> RD
  EXT --> RD
  RD -. stalled lease .-> SCH
  V1 --> K & RL
```

Scoring has **one authority**: `prepareTransaction` in
`lib/server/transactions/ingest.ts`. Manual entry, file upload and the external API
all call it, so a bulk row gets the same score, risk level, decision, explanation
and assessor version (rules baseline v1.1, thresholds 60 / 85) as the same
transaction typed into the form. A test checks this parity.

## 2. Upload workflow

1. **Choose a file** (`/batches/new`): CSV or JSON, at most 4 MB and 10,000 rows.
   Empty templates (headers only, no example rows) and a field table with every
   rule are on the page. The browser pre-checks type and size; the server repeats
   every check.
2. **Upload** (`POST /api/batches`, body = file text, `X-File-Name` header). In one
   request the server:
   - reads at most 4 MB (`413` beyond);
   - parses strictly: RFC 4180 CSV with exact, case-sensitive headers, refusing
     unknown, duplicate or missing columns, or JSON as an array or
     `{ "transactions": [...] }`;
   - refuses any score, risk or decision column (`score`, `riskScore`, `risk`,
     `riskLevel`, `decision`, `recommendation`, `assessment`);
   - validates each row with the same zod schema as the form;
   - marks duplicates, whether repeated in the file or already saved for this
     account;
   - pseudonymises account and device references with the server's HMAC key;
   - stages the rows. Rejected rows keep only their issues, never their values.

   The batch is now **Awaiting confirmation**. Nothing has been saved as a
   transaction or scored.
3. **Preview** (`/batches/{id}`): counts of accepted, rejected and duplicate rows,
   the accepted rows, and every rejected or duplicate row with its reasons.
4. **Confirm** or **Discard**. Only an explicit confirmation queues processing.
   Discarding cancels the batch, and its staged rows are never processed.
5. **Processing.** Progress, status and outcome counts update every 1.5 s. The
   batch ends as:
   - **Completed**: every row was saved;
   - **Partially failed**: some rows were rejected at validation or failed;
   - **Failed**: no row could be saved.

   If rows failed, **Retry failed rows** puts them back in the queue.
6. **Results**: rows sorted by score, highest first. They can be filtered by risk,
   processing status, type, exact account ID (pseudonymised on the server before
   matching), event date range and, in the priority queue, batch ID. Each
   processed row opens the normal transaction page with its explanation.

## 3. External API

All responses are JSON. Errors have the form `{ "error": { "code", "message" } }`.
Authentication uses `Authorization: Bearer <key>` only; cookies are ignored.

| Method and path | Scope | Rate limit (per key) | Notes |
|---|---|---|---|
| `POST /api/v1/batches` | `ingest:write` | 30 / minute | Body `{ "transactions": [ … ] }`, same fields as the template, ≤ 4 MB, ≤ 10,000 rows. **`Idempotency-Key` required** (1–128 chars). `202` + `Location` with the queued batch and the rejected rows. API batches skip the preview: submitting is the confirmation. |
| `GET /api/v1/batches/{id}` | `ingest:read` | 240 / minute | Status, timestamps, row counts, progress, risk counts. Also resumes a stalled batch. |
| `GET /api/v1/batches/{id}/rows` | `ingest:read` | 240 / minute | Per-row outcome, reasons, server score, risk and decision. Filters: `status`, `risk`, `type`, `from`, `to`, `sort=priority\|row`, `limit` ≤ 200, `offset`. |

**Idempotency.** The same key with the same body returns `200` with the original
batch, and nothing is created twice. The same key with a different body returns
`409 idempotency_key_reused`. Two identical requests at the same moment are
resolved by a unique constraint: the loser receives the winner's batch.

**Status codes.**
- `400`: missing Idempotency-Key or a malformed body.
- `401 invalid_api_key`: the key is missing, wrong, revoked or expired. The message is the same in every case.
- `403`: the key lacks the needed scope.
- `404`: the batch belongs to another account or does not exist.
- `413`: the body is over 4 MB.
- `415`: the body is not JSON.
- `422`: zero rows, more than 10,000 rows, or a forbidden field.
- `429`: rate limit hit, with `Retry-After`.

**Keys** are managed on **API access** (`/integrations`), which needs a signed-in
session.
- **Format:** `lnk_<12-char prefix>_<43-char secret>`, with 256 random bits.
- **Storage:** only the prefix and a SHA-256 of the whole key are stored, and lookups compare in constant time.
- **Display:** the full key is shown once.
- **Options:** scopes are chosen per key, expiry is 30, 90 or 365 days, and keys can be revoked at any time.
- **Limit:** at most 10 active keys per account.

```powershell
$key = $env:LAYERNET_API_KEY
$body = @{ transactions = @(@{ sourceTransactionId = "ERP-1001"; eventTime = "2026-06-01T10:00:00Z"; amount = 1500; currency = "PKR"; type = "Purchase"; channel = "Web"; location = "Lahore, PK" }) } | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3040/api/v1/batches -Headers @{ Authorization = "Bearer $key"; "Idempotency-Key" = "erp-export-2026-06-01" } -ContentType "application/json" -Body $body
```

## 4. Database changes

Migration `db/migrations/0002_bulk_ingestion.sql` is new and forward-only.
Migration 0001 is unchanged, and the checksummed migrator records both.

| Object | Purpose |
|---|---|
| `transaction_facts` provenance check | The allowed provenance kinds were extended to `csv-upload`, `json-upload` and `api`, in addition to `manual-entry`. |
| `api_keys` | Owner, name, unique `key_prefix`, `secret_sha256`, `scopes text[]`, `expires_at`, `revoked_at`, `last_used_at`. |
| `ingestion_batches` | Owner, source (`csv-upload` / `json-upload` / `api`), API key, file name, content SHA-256, `UNIQUE (owner_id, idempotency_key)`, status, `total_rows ≤ 10000`, notices, failure reason, created / confirmed / started / completed timestamps, `lease_token`, `lease_expires_at`. |
| `ingestion_rows` | PK `(batch_id, row_number)`, source transaction ID, event time, status (`invalid` / `duplicate` / `pending` / `processed` / `failed`), pseudonymised `input` (NULL for rejected rows), issues, `transaction_id` FK, attempts, last error label, processed time. Indexes for the queue, transaction lookups and owner and status filters. |
| `audit_events` | Append-only (UPDATE and DELETE are blocked by triggers). Records batch uploaded, confirmed, cancelled, retry requested and completed; API batch submitted and idempotent replay; key created, revoked and rejected. Entries carry no raw account IDs and no secrets. |
| `rate_limit_windows` | Fixed-window counters shared through the database, so limits hold across server instances. |

Two changes affect existing code:
- **Point-in-time history:** `listPriorFactsForAccount` now also requires
  `ingested_at ≤ the assessment time`. Without this, a transaction uploaded later
  but **backdated** before an existing one changed that existing one's behavioural
  context. With the fix, each record's context only uses facts that were known
  when it was assessed. Tests cover this.
- **Batch-aware insertion:** `insertTransactionFact` takes a provenance argument,
  and there are new bulk inserts (`insertTransactionFactsBulk`,
  `appendRiskAssessmentsBulk`) that use `jsonb_to_recordset`.

## 5. Batch engine

`lib/server/ingestion/engine.ts`, function `runBatch(db, batchId)`. No transaction
is processed inside the upload request, and 10,000 rows are never handled in one
synchronous step.

- **Lease.** A run claims the batch with a random lease token valid for 60 s and
  renews it with every chunk. A second runner gets `acquired: false`. If a run
  dies, the lease expires and another run continues from the database state.
  Nothing is held in memory between chunks.
- **Order.** Pending rows are taken in `(event_time, row_number)` order, 250 per
  chunk. Rows of one account are therefore always assessed chronologically, and a
  shuffled file gives the same result as a sorted one. Assessments use a
  monotonic ingestion clock, so later rows never see earlier rows as "future".
- **Chunk transaction.** Each chunk is one database transaction: facts and
  assessments are inserted in bulk and the row statuses are updated, all
  together. If it fails, the chunk is rolled back and replayed **row by row**,
  each row in its own transaction, so one bad row cannot block its 249
  neighbours. A failing row is retried up to **3 attempts**, then marked
  `failed`, and only a safe error label is stored.
- **Exactly-once.** The row → transaction link plus a unique source-ID check mean
  a retry never inserts a duplicate fact. The perf retry run verifies this:
  1,000 facts for 1,000 rows, 25 rows retried.
- **Scheduling.** Confirming (or an API submit) schedules the run with Next.js
  `after()`: the response returns at once and processing continues in the same
  function, with a 240 s budget inside `maxDuration = 300`. If the budget runs
  out or the instance stops, the batch is **stalled**: lease expired, rows still
  pending. Any status read (the batch page polls every 1.5 s, and API clients
  poll `GET /api/v1/batches/{id}`) then resumes it. Users can also retry failed
  rows.

**Honest limitation: there is no separate durable worker.** A free, always-on
worker was not available without new infrastructure. The design is durable in
the sense that matters for correctness: all state is in the database, chunks are
transactional, leases expire, and every run resumes where the previous one
stopped. A batch whose processing was interrupted still waits for the next
status read, though. A scheduled trigger (for example Vercel Schedules or a
queue consumer) would remove that wait. It was not added, because it would need
approval and has not been tested.

## 6. User interface

| Page | Contents |
|---|---|
| **Bulk ingestion** `/batches` | Totals across your batches (rows received, saved and scored, Block decisions, rejected or failed). Every value is counted from the database, and empty states are shown when there are no batches. Below that, a batch list with ID, source, file, created time, status, progress and counts, filterable by status. |
| **Upload** `/batches/new` | Drop zone or file chooser, client pre-checks, templates and the field table. |
| **Batch detail** `/batches/{id}` | ID with a copy button, source, timestamps, status badge, a progress bar (`role=progressbar`) and outcome counts (saved, High/Medium/Low, rejected, duplicates, failed). Also the preview with confirm or discard, retry for failed rows, a filterable and paginated results table, a problem-rows table with reasons, and the activity log. |
| **Priority queue** `/suspicious` | Processed rows from every batch, highest score first, with the same filters plus batch ID. |
| **API access** `/integrations` | Create (key shown once), list (prefix only) and revoke keys, plus API usage notes. |

The navigation adds Bulk ingestion and Priority queue under *Fraud analysis*, and
a new *Integrations* group. The research page stays separate and unchanged.
Forms use controlled inputs with labels, `aria-invalid` and `role=alert` errors.
Tables have captions and header scopes. Layouts were checked at 1280 px and
375 px (no horizontal overflow).

## 7. Tests

| Suite | Tests | What it proves |
|---|---|---|
| `tests/server/batches.test.ts` | 31 | Upload and preview without saving. Per-row reasons. Confirm then process. Scoring parity with manual entry. JSON upload. Duplicates in the file and against saved records. Discard. Templates. Size, row and type limits. Forbidden score columns. Chronological processing of shuffled rows. Backdated uploads not changing earlier context. Transient failure then retry, with no duplicates. Persistent failure, then user retry. Expired-lease resume. Concurrent runners (one lease). Race duplicates. Filters. Rate limits. API key lifecycle, scopes, expiry and revocation. Idempotency replay and conflict. Auth failures audited. Owner isolation (other user → 404). Audit events. No raw account IDs anywhere in the database, audit entries or responses. |
| `tests/unit/ingestionParse.test.ts` | 32 | The CSV parser (quotes, CRLF, BOM, multiline values), header rules, JSON shapes, row limits, pseudonymisation, `prepareTransaction` parity, and one clear message for an unparseable date. |
| Existing suites | 54 | Unchanged behaviour. Migration expectations were updated to 2 migrations. |
| **Total `npm test`** | **117 passed** | Run three times in a row with no failures. |
| `npm run test:perf` | 4 | Section 8. |

End-to-end browser check, on the production build with a throwaway database:
- sign up, then upload a deterministic 43-row synthetic CSV;
- preview shows 40 accepted, 2 rejected and 1 duplicate;
- confirm, then background processing completes with 40 saved;
- results sorted by score; the Medium filter returns 5, matching the counts;
- the transaction page shows the point-in-time history (0 earlier for the account's first event, 8 for a later one);
- the priority queue works;
- create an API key, then check: no Idempotency-Key → 400, submit → 202, replay → 200 with the same batch, changed body → 409, wrong or missing key → 401, a `riskScore` field is rejected, polling reaches the final state, and rows come back with server scores;
- revoke the key, then the API → 401;
- server error log empty.

The test data was deleted afterwards.

## 8. Performance (measured)

`npm run test:perf` (`tests/perf/batchPerformance.perf.ts`) runs the complete
workflow through the real route handlers: upload (parse, validate, stage), then
confirm, then the engine until finished, then status and priority reads. It uses
a **file-backed** PGlite database in a temporary directory and deterministic
synthetic fixtures with fixed seeds, in shuffled event order.

Environment: Windows 11, Node.js v24.12.0, x64, PGlite 0.6.1 (file-backed), one
process. Single run on 2026-12-03; expect run-to-run variation.

| Rows (accounts) | Upload + validate + stage | Processing | Rows/s | Chunks | DB statements (processing) | Status read (median) | Priority page | Peak RSS / heap | Result |
|---|---|---|---|---|---|---|---|---|---|
| 100 (10) | 174 ms | 300 ms | 333 | 1 | 11 | 13 ms | 32 ms | 316 / 39 MB | completed, 100/100 saved, 0 failed |
| 1,000 (20) | 316 ms | 754 ms | 1,326 | 4 | 26 | 21 ms | 53 ms | 340 / 50 MB | completed, 1,000/1,000, 0 failed |
| **10,000 (100)** | **2,416 ms** (1,059 KB CSV) | **7,294 ms** | 1,371 | 40 | 206 | 124 ms | 269 ms | 371 / 43 MB | **completed, 10,000/10,000 saved and scored, 0 failed** |
| 1,000 with injected failures | 175 ms | 7,841 ms | 128 | 5 (4 row-by-row) | 3,969 | 20 ms | 48 ms | 359 / 84 MB | completed, 1,000/1,000; 25 rows retried once; 0 duplicates |

The 100-row figure includes warm-up of the first run. In the injected-failure
case, every 40th row fails on its first attempt. This forces the row-by-row
fallback for 4 chunks, which shows the cost of the safe path: about 10× slower
than bulk, and still correct.

**What this does and does not establish.** The complete 10,000-row workflow
passes on the **local embedded-database environment**: every row is saved and
scored exactly once, in one engine run of about 7.3 s, well inside the 240 s
budget. It has **not** been run on a hosted deployment (Vercel functions and
Neon). There, every one of the ~206 statements is a network round trip, and
function time limits apply. **The system is not claimed to process 10,000
transactions on a hosted target** until the same test passes there.

## 9. Security assessment

| Area | Control | Verified by |
|---|---|---|
| Authentication | Session cookie for UI and `/api/*` (proxy and route checks). Bearer key for `/api/v1/*`, with cookies ignored there. | Tests: 401 without a key or session |
| Isolation | Every query is filtered by `owner_id`. Another user's batch or rows return 404, and an API key acts only for its owner. | Owner-scoping tests |
| Authorisation | Key scopes `ingest:write` / `ingest:read` (403 otherwise), expiry, revocation. | Tests, browser check |
| Secrets | Keys are stored as SHA-256 only, compared in constant time and shown once. They never appear in listings, logs, audit entries or errors. | Test reads raw `api_keys` rows |
| Trust boundary | Scores, risk levels and decisions from clients are refused (422 / row issues). The owner comes from the session or key, never from the body. | Tests, browser check |
| Input limits | 4 MB bounded read (streamed, aborts early), 10,000 rows, strict CSV/JSON parsing, zod validation, IDs restricted to `[A-Za-z0-9._:-]{1,128}`, at most 10 issues per row. | Unit and server tests |
| Abuse | DB-backed rate limits: uploads 20/h per user, API writes 30/min and reads 240/min per key, key creation 10/h. `429` with `Retry-After`. | Tests |
| Privacy | Account and device references are pseudonymised (HMAC) before staging. Rejected rows store no values. Errors store only a class or code label. Account filters are pseudonymised server-side. | Test greps database text, responses and audit for raw IDs |
| Errors | Safe messages only. Internal errors return 500 without detail. | Journey and batch tests |
| Audit | Append-only `audit_events` (DB triggers block UPDATE and DELETE). | Tests |
| Consistency | Transactional chunks, leases, unique constraints, idempotency keys. | Retry, concurrency and race tests |
| Same-origin writes | The existing cross-site write protection applies to the session-based batch routes. | Batch test: cross-site upload → 403 |

Residual risks:
- No CAPTCHA or bot protection on sign-up (unchanged from the prototype).
- Keys are bearer secrets, so leaked keys stay valid until revoked or expired.
- Rate-limit windows are fixed, not sliding.
- The 4 MB cap keeps requests under the hosting body limit, but multi-file
  batches beyond 10,000 rows are not supported.

## 10. Run it locally (Windows PowerShell)

From the repository on branch `feat/fyp1-bulk-ingestion`:

```powershell
cd .\layernet0.2_folder
```

```powershell
npm install
```

```powershell
npm run setup
```

```powershell
npm run dev
```

Open http://127.0.0.1:3040, create an account, then go to **Bulk ingestion →
Upload a file**. To try the API, create a key under **API access** and use the
PowerShell example above.

Checks:

```powershell
npm test
```

```powershell
npm run test:perf
```

```powershell
npm run lint
```

```powershell
npm run typecheck
```

```powershell
npm run build
```

## 11. Remaining limitations

1. **No separate durable worker.** Interrupted processing resumes on the next
   status read or retry, not on its own (section 5).
2. **The hosted path is untested.** Neon and Vercel were not deployed or measured
   for bulk ingestion, and the 10,000-row capability is verified locally only.
3. **No workspaces or roles.** Isolation is per user; scopes apply only to API
   keys.
4. **One file per batch**, at most 4 MB and 10,000 rows. There is no resumable
   upload or streaming parse for larger files.
5. **No webhooks or callbacks.** API clients poll for status.
6. **Scores are the uncalibrated rules baseline v1.1.** Behavioural features stay
   display-only, and no ML model scores bulk rows.
7. Failed-row retry is manual after 3 automatic attempts; there is no
   dead-letter export.

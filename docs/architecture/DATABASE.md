# LayerNet Database (PostgreSQL on Neon)

**Status (2026-11-28):** schema and server repository layer implemented and tested; **not yet used by the running app**. The app still stores history in the browser (`localStorage`). Wiring the API routes to this layer needs authentication first (Clerk, pending), because every read and write is scoped to a signed-in user's workspace.

Design source: [`DATA_CONTRACT_v1.md`](./DATA_CONTRACT_v1.md) (decisions D1–D4, D6–D10 approved; D5 retention open).

## Provisioning

| Item | Value |
|---|---|
| Provider | Neon via the Vercel Marketplace, resource `layernet-db`, **Free plan** |
| Region | `iad1` (AWS us-east-1) |
| Neon Auth | Off (sign-in will be Clerk) |
| Connected project | `me-18c8/layernet` |
| Env vars (set by the integration) | `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct), plus `PG*` / `POSTGRES_*` aliases |

One database currently serves Development, Preview and Production. Before real data is stored, decide whether previews should get Neon branches (open item below).

Local setup: the two `DATABASE_URL*` keys were appended to `.env.local` (Git-ignored); existing keys were left unchanged. Values are never printed by any script.

## Schema (`db/migrations/`)

`0001_core_identity_facts_assessments.sql` creates `workspaces`, `users`, `memberships`, `transaction_facts`, `risk_assessments`, `audit_events`. Investigation cases come in a later migration with their UI.

Enforced **in the database**, not only in application code:

| Rule | Mechanism |
|---|---|
| Facts, assessments and audit events are never updated | `BEFORE UPDATE` triggers raise |
| Audit events are never deleted or truncated | `BEFORE DELETE` / `TRUNCATE` triggers raise |
| Facts/assessments are deleted only by the audited admin path (D6) | Delete trigger requires transaction-local `layernet.audited_delete = 'on'` |
| An assessment scores a transaction of its **own** workspace | Composite FK `(workspace_id, transaction_id)` |
| One `sourceTransactionId` per workspace (import de-duplication) | `UNIQUE (workspace_id, source_transaction_id)` |
| Currency required except legacy imports (D10) | `CHECK` |
| Score semantics (rules ⇒ uncalibrated heuristic; calibrated ⇒ reference + 0–1 scale; model ⇒ artifact SHA-256; non-legacy ⇒ input hash + time) | `CHECK` constraints mirroring `RiskAssessmentSchema` |

## Migrations

```
npm run db:migrate
```

Forward-only. Each migration runs in its own transaction with its `schema_migrations` row. Applied migrations are immutable: the runner stops if an applied file's SHA-256 (line endings normalised) changed or if its file is missing. Fixes go in a new numbered file.

Applied to Neon on 2026-11-28: `0001_core_identity_facts_assessments` (re-run: "up to date").

## Code

| File | Role |
|---|---|
| `lib/server/db/database.ts` | `Database` interface (parameterised `query`, `exec`, `transaction`) |
| `lib/server/db/neon.ts` | Lazy Neon `Pool` adapter; importing it never needs `DATABASE_URL` (safe for `next build`); handles idle-connection `error` events (which would otherwise crash the process) and logs only the error name and code |
| `lib/server/db/repository.ts` | Workspace, user, membership, fact, assessment and audit functions; zod validation on every write **and** read; every query takes an explicit `workspaceId`; amounts that `numeric(20,4)` cannot store exactly (more than 4 decimals, or ≥ 10¹⁶) are refused before writing instead of being rounded |
| `lib/server/db/migrator.mjs` | Migration runner shared by CLI and tests |
| `lib/server/db/__tests__/` | 26 tests on PGlite (in-process Postgres) running the real migrations, plus 3 adapter tests with a stand-in pool |

## Validation (2026-11-28)

- PGlite suite: 24/24 pass (runner idempotence, checksum and missing-file refusal, rollback of a failing migration, round-trip of facts and assessments, duplicate handling, cross-workspace isolation, shadow vs primary, immutability and audited deletion triggers, raw-SQL bypass attempts).
- Neon smoke test, inside a transaction that was rolled back (no rows left): insert succeeded; `UPDATE` and `DELETE` of a fact were refused by the triggers; all 7 tables present. The first connection attempt failed with a WebSocket error (consistent with the Free-plan compute waking from suspend) and succeeded on retry.

## Not done / open

1. **Not wired into the app.** Needs Clerk (pending terms acceptance) → API routes that resolve user → membership → `roleCan` → repository.
2. **Row-Level Security** not enabled (see the Phase 2 update below for the runtime role): the app currently connects as the database owner, which bypasses RLS. Isolation currently relies on the mandatory `workspaceId` parameter. Planned: a separate least-privilege app role without UPDATE/DELETE grants, plus RLS policies.
3. **Pseudonymization (D4)** of `accountRef`/`deviceRef` needs a server-held HMAC key (`LAYERNET_PSEUDONYM_KEY`) — not created yet.
4. **Preview isolation:** previews and production share one database.
5. **Retention (D5)** still needs an owner decision.
6. **Legacy import UI** (explicit, never automatic) not built.
7. Connection retry for Neon cold starts not implemented.

## Update — 2026-11-28 (pre-merge audit of PR #10)

The audit found two defects, fixed before merge:

1. **Silent rounding of amounts.** `numeric(20,4)` stored an input of `10.123456` as `10.1235`, changing an immutable fact, and values ≥ 10¹⁶ failed with a raw overflow error. `insertTransactionFact` now throws `UnstorableAmountError` and writes nothing. Tests cover exact storage up to 4 decimals and refusal of 5+ decimals and ≥ 10¹⁶.
2. **Unhandled pool errors.** An idle-connection failure is emitted by the pool as an `error` event; with no listener Node can terminate the process. The adapter and the migrate script now listen and log the error code only (no connection details). Tests confirm the listener exists, emitting no longer throws, and the log contains no credentials or host.

Also observed in the audit and still open: the database owner can disable the protective triggers (see item 2 above, least-privilege role), and two simultaneous migration runs fail one of them cleanly rather than waiting.

## Update — 2026-11-28 (Phase 2: cases, runtime role, records APIs)

**Migrations 0003 and 0004 are applied to Neon** (both additive).

- **0003 — investigation cases.**
  - `investigation_cases` holds the current state of each case. It changes only in `status`, `assignee_user_id`, `closed_at` and `disposition`, and only together with a history event.
  - `case_events` is append-only (update, delete and truncate are blocked). `seq` gives each case's history a total order.
  - `case_transactions` holds the current links. Composite foreign keys keep a case's transactions inside its own workspace.
  - Code: `lib/server/db/cases.ts`. Every change locks the case row and writes its event in the same transaction.
- **0004 — runtime role.**
  - `layernet_app` (NOLOGIN) has only the privileges the app uses:
    - append-only tables: `SELECT` and `INSERT`;
    - column-level `UPDATE` where the app changes state;
    - `DELETE` only on case links and limiter counters.
  - It owns no table, so it cannot disable triggers, truncate, alter, drop or create anything.
  - `lib/server/db/__tests__/runtimeRole.test.ts` fails if a new table is added without grants.
  - Earlier open items now resolved:
    - The owner-can-disable-triggers risk is closed once the app connects as the runtime role.
    - Concurrent migration runs now wait on an advisory lock (since PR #11).

**Verified on live Neon (Postgres 18):**
- `layernet_app` has no special attributes, owns no tables, and can read every application table.
- Acting as `layernet_app` inside a transaction that was rolled back, each of these was **denied**:
  - updating or deleting facts;
  - truncating audit events;
  - disabling triggers;
  - creating tables;
  - rewriting `schema_migrations`;
  - editing case history.
- The only membership in `layernet_app` is the automatic admin-only one Postgres gives the creating role (no `SET`, no `INHERIT`).

### Runtime role — owner steps

**Step 1 done 2026-11-29** (owner-approved): `layernet_runtime` exists on Neon. It is not a superuser and not in `neon_superuser`. Verified through the app's own database adapter: reads, rate limits and leases work; updating or deleting facts, truncating, disabling triggers, creating tables or roles, and rewriting migrations are denied. Steps 2–3 (switching the app's `DATABASE_URL`) are still open, so the app still connects as the owner role.

1. Create the login. This writes its connection string to the git-ignored `.env.runtime.local`. The password is generated and never printed.

   ```powershell
   node --env-file=.env.local scripts/db-create-runtime-login.mjs --confirm
   ```

2. Use that URL as the app's `DATABASE_URL`, locally and in Vercel.
3. Keep `DATABASE_URL_UNPOOLED` (owner) **only** for `npm run db:migrate`, and keep it out of the app's runtime environment where possible.

Create the login with this script (SQL), not in the Neon console. Roles created in the console join `neon_superuser`, which would defeat the purpose.

### Pseudonymization (D4) — implemented; key configured locally only

- `POST /api/transactions` HMACs `accountRef` and `deviceRef` with `LAYERNET_PSEUDONYM_KEY` (minimum 32 characters), giving `hmac1:<sha256 hex>`.
- Without the key, the references are **dropped**, never stored raw, and the API response says so in `notices`.
- Generate the key with `node scripts/generate-pseudonym-key.mjs [--file .env.local]`. The script:
  - appends 32 random bytes (43 base64url characters) and never prints the value;
  - refuses if the variable is already set, and refuses any file that git does not ignore.
- Rotation: changing the key makes new references unlinkable to old ones. Rotate only by deliberate owner decision, never by re-running the script.
- Hosted environments: copy the value into the provider's secret store by hand, one key per environment. Not set on Vercel yet (owner decision pending).
- 2026-11-29: key generated in the local `.env.local`. Checked as the runtime role on Neon, inside a rolled-back transaction: ingest read the key from the environment, stored `hmac1:` references, and no raw value was found in `transaction_facts`.

### Records APIs

All routes are scoped to the caller's workspace; a record in another workspace returns 404. Every write is origin-checked, limited by `RECORDS_WRITE_POLICY`, and validated.

| Route | Permission(s) |
|---|---|
| `GET /api/transactions` | `transaction.read`, `assessment.read` |
| `POST /api/transactions` | `transaction.create`, `assessment.create` |
| `GET /api/transactions/{id}` | `transaction.read`, `assessment.read` |
| `GET /api/cases`, `GET /api/cases/{id}` | `case.read` |
| `POST /api/cases` | `case.create` |
| `POST /api/cases/{id}/events` | depends on the change (below) |

Permissions for `POST /api/cases/{id}/events`:
- comment, or a status change on an open case: `case.comment`;
- link or unlink a transaction: `case.create`;
- assign: `case.assign`;
- close, or reopen a closed case: `case.close`.

How `POST /api/transactions` behaves:
- The server scores the transaction with the rules baseline (an uncalibrated heuristic, 0–100). A client-supplied score is rejected.
- The fact and its first assessment are written in one transaction.
- A repeated `sourceTransactionId` returns 409 and changes nothing.
- An amount that would be rounded returns 422.
- The currency is required and kept as entered; there is no FX conversion.

The UI still uses browser-local history. Wiring it to these APIs, and the legacy import, are Phase 3.

## Update — 2026-11-29 (Phase 3: the UI uses the workspace records)

### Where history lives
- **Signed in (Clerk configured):** the workspace records APIs are the source of truth. `app/layout.tsx` sets `RecordsModeProvider mode="server"`.
  - Analysis posts to `POST /api/transactions`.
  - History, Dashboard, Analytics, Health and the shell read `GET /api/transactions` (latest 500).
- **Dev-only E2E bypass (no Clerk):** browser storage, exactly as before (`mode="local"`), so the Playwright suite keeps testing the UI without a database.
- A `401` is retried once after 1.2 s, because Clerk refreshes its short-lived session token in the background. A real sign-out still shows "Your session has ended".

### Behavioural context is computed on the server
- `POST /api/transactions` returns `analysis`: the rules result plus baseline features from earlier transactions of the same account in the same workspace (`lib/server/transactions/analysis.ts`, `listPriorFactsForAccount`).
- Accounts are matched by pseudonym, so the browser never needs the key, and no endpoint hands out a pseudonym for an arbitrary value.
- The stored score is unaffected: the baseline is display context only, as before.

### Legacy import (DATA_CONTRACT_v1 §6.4) — implemented
- **UI:** Settings → "Browser history on this device":
  - read-only preview: counts of already-saved, unknown-currency and with-ID records, plus the first rows;
  - an explicit "Import N record(s)" confirmation;
  - a summary of imported, skipped and rejected records, with reasons.
- **Server:** `POST /api/imports/legacy` (admin, `data.import`), at most 200 records and 512 KB per request; the UI sends batches of 200. Each request is one batch:
  - records are validated with the local-history decoder;
  - account and device IDs are pseudonymized before mapping, and the raw values are never stored;
  - records are mapped by `mapLegacyLocalRecord`: `unrecorded-legacy`, `assessedAt: null`, `inputSha256: null`, and a missing currency becomes `null`;
  - existing source IDs are skipped, never overwritten;
  - facts, assessments and one `data.imported` audit event with the counts are written in one transaction.
- The browser copy is never changed by the import. "Clear this browser's copy" is a separate, confirmed action, and it does not touch workspace records.

### Verified 2026-11-29 (local dev server, real Clerk session, Neon as `layernet_runtime`)
- **Analysis form:** saved `VERIFY-UI-2026-11-29-002`. The server matched the earlier `VERIFY-RUNTIME-…-001` by account pseudonym (1 prior transaction, PKR 9,800.50 in 24 h).
- **Import:** 2 synthetic local records → imported 1 (`VERIFY-LEGACY-2026-11-29-003`: currency `null`, legacy score 61 "Review"), skipped 1 duplicate. One `data.imported` audit event. 0 raw IDs stored.
- **Browser copy:** cleared afterwards through the UI; the workspace still has 3 records.

### Not done
- **Batch rollback** (delete by `importBatchId`, admin-only and audited as `data.deleted`) is not implemented. The runtime role cannot delete facts by design, so it needs an owner-defined, audited path.
- **Cases UI:** the APIs exist, but there is no screen yet.
- **Workspace switching:** requests use the default (oldest) workspace; there is no switcher yet.
- **List limit:** History and the analytics read at most the latest 500 records; there is no pagination yet.

## Update — 2026-12-09 (model assessments, migration 0005)

**Migration 0005 (`db/migrations/0005_model_assessments.sql`) was applied to the Production database on 2026-12-11**, by owner approval, immediately before PR #31 was merged (`8e9f70b`). The 8 existing assessments were unchanged (the same MD5 fingerprint over every original column before and after), and the gap between the migration and the merge was about two minutes.

**Rehearsal on a Neon branch (2026-12-11).** The owner created a branch of the production database (separate endpoint, checked by hostname). `scripts/db-migrate.mjs` applied 0005 there on top of 0001–0004. Results:

- The 8 existing assessments (7 rules, 1 legacy-import rules) are unchanged: an MD5 fingerprint over every original column was identical before and after.
- In a rolled-back transaction: a model row with an explanation was accepted; a model row without one, a new non-legacy rules row, and a rules row with an explanation were refused (`23514`, `risk_assessments_model_explained` / `risk_assessments_no_new_rules`); a legacy-import rules row was accepted. Both new constraints are `NOT VALID`, as designed.

**Production order (followed 2026-12-11).** One database serves Development, Preview and Production, and the code on `main` before the merge still wrote rules assessments, which 0005 refuses. So 0005 was applied immediately before the merge, and the merge followed at once.

- Adds nullable `risk_assessments.explanation jsonb` (the model's stored explanation; see `docs/ml/MODEL_SERVING_CONTRACT_v2.md`).
- `risk_assessments_model_explained` (NOT VALID): a model assessment must have an explanation.
- `risk_assessments_no_new_rules` (NOT VALID): a rules assessment is accepted only with `legacy_import = true`. The rules baseline no longer produces assessments.
- Both constraints are `NOT VALID`, so existing rows (historical rules scores) are not re-checked and stay untouched; new rows are checked.
- **Defect found in Production on 2026-12-22, fixed in PR #44.** The application contract had the same rule but also applied it when reading, so one old rules score made the transaction list fail with 422 for its workspace (History, Dashboard and Analytics) from the release of PR #31 on. Rows are now read with `StoredRiskAssessmentSchema`, and only writes use the stricter `RiskAssessmentSchema`. The tests had missed it because every test database was new.
- A transaction the model cannot score is stored as a fact with no assessment; the API reports `modelStatus: {status: "unavailable", reasons}` for it.

## Update — 2026-12-13 (invitations and member management, migration 0006)

Milestone B step B2 (`docs/MILESTONE_B_PLAN_v1.md` §3; planned there as "migration 0005" before that number went to the model assessments). **Applied to the Production database on 2026-12-13**, by owner approval, after PR #36 merged (`f0e6c70`) and after the branch rehearsal below. Row counts and an MD5 fingerprint of every data table were identical before and after, and the runtime role's privileges matched the plan (13 catalog checks).

- **`workspace_invitations`:** workspace, role, `token_sha256` (unique; the token itself is never stored), creator, `created_at`, `expires_at` (after `created_at`, at most 14 days), and `used_by`/`used_at` or `revoked_by`/`revoked_at` (never both). A trigger refuses any change to a row that was used or revoked.
- **Audit actions:** `member.invited` and `member.invitation-revoked` added to the `audit_events.action` check.
- **Runtime role:** SELECT, INSERT and DELETE (pruning) on `workspace_invitations`, UPDATE only of the used/revoked columns, and DELETE on `memberships` (removal and leaving, each audited as `member.revoked`).
- **Code:** `lib/server/db/members.ts`. Invitation create, list, revoke and accept (single use through one atomic `UPDATE … RETURNING`; an existing member keeps their role and does not use the invitation up); role change, removal and leaving lock the workspace's memberships (`FOR UPDATE`) and refuse to leave the workspace without an admin; 20 open invitations per workspace; ended rows pruned 30 days after they ended (`pruneEndedInvitations`; nothing calls it yet).
- **Tests:** `lib/server/db/__tests__/members.test.ts`, plus the runtime-role checks in `runtimeRole.test.ts`. PGlite has a single connection, so the "concurrent" tests run their statements one after another; concurrency safety rests on the atomic `UPDATE` and the row locks, not on those tests.
- **Routes:** B3 (see below). **UI:** B4.

**Rehearsal on a Neon branch (2026-12-13).** The owner created a new branch of the production database (separate endpoint, checked by hostname before every step). `scripts/db-migrate.mjs` applied 0006 on top of 0001–0005; a second run reported "up to date".

- Row counts and an MD5 fingerprint of every data table (workspaces, users, memberships, facts, assessments, audit events, cases, case events, case links) were identical before and after.
- In a rolled-back transaction: an invitation insert, both new audit actions, marking it used, deleting a membership and pruning the invitation were accepted; an unknown audit action and an expiry over 14 days were refused (`23514`), and changing a used invitation was refused by the trigger (`23001`). No invitation remained afterwards.
- The owner role cannot `SET ROLE layernet_app` on Neon, so the runtime role's privileges were checked in the catalog (`has_table_privilege`, `has_column_privilege`): SELECT, INSERT and DELETE on `workspace_invitations`, UPDATE only of `used_by`, `used_at`, `revoked_by`, `revoked_at` (not `token_sha256`, `role` or `expires_at`), DELETE on `memberships`, and still no DELETE on `audit_events`.

## Update — 2026-12-13 (member and invitation routes, Milestone B step B3)

| Method + path | Who | Notes |
|---|---|---|
| GET `/api/workspace/members` | admin | members with role and `grantedAt` |
| PATCH `/api/workspace/members/[userId]` | admin | `{role}`; 409 if no admin would remain |
| DELETE `/api/workspace/members/[userId]` | admin, or the caller's own id (leave) | 409 for the last admin |
| GET `/api/workspace/invitations` | admin | never a token or hash (added to the plan's list for the B4 members page) |
| POST `/api/workspace/invitations` | admin | `{role, expiresInDays?}`; returns `invitePath: "/invite#<token>"` once; prunes rows that ended over 30 days ago |
| DELETE `/api/workspace/invitations/[id]` | admin | revoke |
| POST `/api/invitations/accept` | any signed-in user | `{token}` in the body; the workspace header is ignored; every unusable token gets the same 404 |

- All use `beginRecordsRequest`: server-side permission in the selected workspace, origin check and shared write limits on writes, size-limited JSON bodies, `Cache-Control: no-store`. Another workspace's member or invitation is 404.
- **A user with no workspace** (left or removed everywhere) now gets a new personal workspace on their next request, as on first sign-in (`resolveAccess`), instead of a 403 on everything. Without this they could not accept a new invitation.
- Tests: `app/api/__tests__/members.routes.test.ts` (permission matrix, isolation, guards, validation, single use, token never in a later response, the console or audit events) and `lib/server/auth/__tests__/access.test.ts`.

## Update — 2026-12-22 (CSV upload and review queue, migration 0007; branch `feat/csv-upload-review-queue`, not merged)

**Migration 0007 (`db/migrations/0007_csv_upload_provenance.sql`) was applied to the Production database on 2026-12-22**, by owner approval, before the merge of PR #44. A Neon snapshot was made first. Row counts and fingerprints of all other tables were identical before and after. Neon does not support schema-only branches for this project, so the rehearsal ran on a local Postgres 18.7 whose structure was compared with Production and was identical. It widens one CHECK so `transaction_facts.provenance_kind` also accepts `csv-upload`. No row, column, grant or other constraint changes, and the code now in production keeps working after it. Code from before PR #44 cannot read a `csv-upload` row: its transaction list fails with 422 for that workspace. So never roll back past PR #44 once such a row exists; correct forward instead. Preview deployments cannot write such a row: `LAYERNET_DATABASE_URL` is set for Production only (checked in the Vercel settings on 2026-12-23), so previews refuse every database request. Merging first would make every upload fail with a constraint error (nothing would be saved wrongly; the whole batch rolls back).

| Method + path | Who | Notes |
|---|---|---|
| POST `/api/transactions/upload` | `transaction.create` and `assessment.create` (analyst and above) | `{records: [...]}`, at most 25 rows and 128 KiB; one result per row: `scored`, `unscored` with reasons, `duplicate`, `rejected` with reasons |
| GET `/api/review-queue` | `transaction.read`, `assessment.read`, `case.read` (everyone) | `{items, total}`; at most 100 items |

- Both use `beginRecordsRequest`, so session, workspace, permission, origin and write-limit checks are the shared ones.
- **Upload.** The browser reads the file (1 MB and 1,000 rows at most) and sends batches of 25. The server validates every row again with the schema used for a manually entered transaction, so a request cannot set a score, decision or provenance. Rows are stored first, then scored oldest first by the deployed Transformer. Facts, assessments and one `data.imported` audit event (counts only) are written in one database transaction per batch.
- **Why 25 rows.** With the real model a batch of 100 rows took 11 to 23 seconds on the development laptop, too close to the 30-second limit of a write lease.
- **Not scored means no score.** Other currencies, transaction types or channels, and rows without an account, are saved and listed with the reason. Nothing is converted or guessed.
- **Queue.** A query over existing records, with nothing extra stored: the latest primary assessment says Review or Block and the transaction is in no case. Block first, then the highest score; old rules scores use another scale and come last.
- **Known limits.** (1) An analyst can take an item out of the queue only by putting it in a case; closing a case needs a lead. (2) Uploading older rows later does not rescore newer transactions already saved, so upload files in time order. (3) Batches that succeeded stay saved if a later one fails; sending the file again skips them as duplicates.

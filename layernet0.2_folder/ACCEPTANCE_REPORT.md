# Acceptance report — FYP-I 40% prototype

Date: 2026-12-03. Environment: Windows 11, Node.js 22+, Next.js 16.4.6, embedded
PostgreSQL (PGlite 0.6.1). Branch `fyp-40-percent-demo`.

## Automated checks

| Check | Result |
|---|---|
| `npm test` | **54 / 54 passed** (6 files: API journey 24, database 3, validation and passwords, rules parity, research evidence, UI forms) |
| `npm run lint` | Passed, no warnings |
| `npm run typecheck` | Passed (TypeScript strict) |
| `npm run build` | Passed; 19 routes |
| `npm start` (production) on http://127.0.0.1:3040 | Health OK (embedded database, 1 migration applied); all pages 200 when signed in; signed-out page → 307 to sign-in; signed-out API → 401; CSP without `unsafe-eval` |

## Per layer

| Layer | Component | Acceptance criterion | Evidence | Status |
|---|---|---|---|---|
| L1 | UI and navigation | Every nav item opens a working page; mobile menu works; no dead links | Browser check, desktop and 375 px mobile; all 7 app pages return 200; FYP-II roadmap items are not links | Pass |
| L1 | Transaction input form | Controlled inputs; all fields labelled | `tests/ui/forms.test.tsx`; browser check | Pass |
| L1 | Input validation | Clear messages, `aria-invalid`, focus on first invalid field; server validates again | UI tests; `validation.test.ts` (7 rejection cases plus unknown fields); journey tests for 422, bad decimals, future dates | Pass |
| L2 | Backend and core APIs | Analyse, list, detail, analytics, auth and health endpoints with correct status codes | Journey tests: 201, 409 duplicate, 422, 400/415/413, 403 cross-site write, 404 other user's record, 500 without leaking detail, health 503/200 | Pass |
| L3 | Database persistence | Saved records survive a restart; history cannot be rewritten | Records entered in dev were still listed after a production restart; append-only trigger test | Pass |
| L3 | Basic authentication | Accounts, sessions, sign-out, lockout; pages and APIs need a session | Journey tests; browser redirect check; scrypt hash test; HttpOnly session cookie | Pass |
| L3 | Frontend–backend–DB integration | Form → API → database → result → history → dashboard | Browser journey with 4 manual transactions (scores 73, 85, 25, 34); production check via HTTP | Pass |
| L4 | Rules-based scoring v1.1 | Formula and thresholds unchanged | `fraudAnalysis.ts` and `riskBands.ts` byte-identical to the main project (parity test); thresholds 60 and 85 | Pass |
| L4 | Behavioural analysis (display only) | Shown as context; does not change the score | `usedInScore: false`; panel label; score parity test | Pass |
| L4 | Initial ML research | Uses only recorded results; no live-model claim | `researchEvidence.test.ts` matches every figure to `ml/reports/*`; page states no model runs | Pass |
| L5 | Results, dashboard, history, analytics | Values come from saved records; empty states when there are none | Browser check; analytics test (average 64.3, score bands) | Pass |
| L5 | Initial testing | Automated suite runs offline | 54 tests, no network | Pass |

## Bulk ingestion (branch `feat/fyp1-bulk-ingestion`)

Re-checked on 2026-12-03 after adding bulk ingestion (Node.js v24.12.0):

| Check | Result |
|---|---|
| `npm test` | **117 / 117 passed** (8 files: the 54 above, plus 31 batch and API server tests and 32 parsing and validation unit tests). Three consecutive runs. |
| `npm run test:perf` | **4 / 4 passed**: complete workflow at 100, 1,000 and 10,000 rows, and 1,000 rows with injected failures. All rows saved and scored exactly once (file-backed PGlite). Figures in `BULK_INGESTION.md` §8. |
| `npm run lint`, `npm run typecheck` | Passed |
| `npm run build` | Passed; 37 routes |
| Browser end-to-end on the production build | Upload → preview (40 accepted / 2 rejected / 1 duplicate) → confirm → background processing → results, filters, transaction detail, priority queue. API key create → v1 submit / replay / conflict / 401 → revoke → 401. Mobile 375 px without overflow. |

| Capability | Acceptance criterion | Status |
|---|---|---|
| File upload | Templates, field help, limits, per-row validation, duplicates, partial success, preview, nothing processed before confirmation | Pass |
| External API | Hashed keys, scopes, expiry, revocation, rate limits, idempotency, audit, owner from the key only | Pass |
| Batch engine | DB-backed jobs, chunking, leases, resume, retries, per-row and batch status | Pass (no separate worker; resumes on the next status read) |
| Scoring | Same `prepareTransaction` as manual entry; client scores refused | Pass |
| Temporal correctness | Chronological processing per account; backdated uploads cannot change earlier context | Pass |
| 10,000 rows | Complete workflow on the target environment | **Local only.** Not run on a hosted deployment. |

## Not verified

- **Hosted deployment (Vercel + Neon)**: not deployed and not tested against a live
  Neon database. The Postgres (Neon) code path compiles and type-checks, but
  no automated test or manual run has exercised it. The same SQL migration
  and queries were verified on embedded PostgreSQL. See `DEPLOYMENT_VERCEL.md`.
- Browsers other than the Chromium-based app pane were not tested.
- Bulk ingestion performance was measured locally only (`BULK_INGESTION.md` §8),
  not on a hosted database.

## Data honesty

The database starts empty. No sample, seeded or generated transactions ship with
the prototype. The records used during verification were typed in by hand and were
deleted before the branch was committed. Research figures are copied from the
main project's verified reports and not recomputed.

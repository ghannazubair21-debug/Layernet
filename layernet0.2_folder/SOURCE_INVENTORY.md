# Source inventory — FYP-I 40% prototype

Origin key, relative to the main LayerNet project at the repository root:

- **Verbatim**: byte-for-byte copy of the main project's file at the same path.
  `tests/unit/rulesParity.test.ts` re-checks the two scoring files on every test run.
- **Adapted**: derived from a main-project file, with the change listed.
- **New**: written for this prototype. Mostly simplifications of a main-project
  feature for the 40% scope.

Paths are relative to `layernet0.2_folder/`.

## L1 — Presentation

### 1. UI and navigation
| File | Origin |
|---|---|
| `components/AppShell.tsx` | New: sidebar groups (Overview, Fraud analysis, Research, Project), mobile drawer with focus trap, account and theme controls |
| `components/BrandMark.tsx`, `DecisionBadge.tsx`, `ErrorState.tsx`, `ScopeNote.tsx` | New |
| `components/Panel.tsx`, `PageHeader.tsx`, `StatCard.tsx`, `RiskBadge.tsx`, `ScoreIndicator.tsx`, `EmptyState.tsx`, `LoadingSkeleton.tsx` | Verbatim |
| `components/theme.ts`, `components/ThemeProvider.tsx`, `lib/themeInitScript.ts` | Verbatim (System / Light / Dark theme) |
| `app/globals.css` | Adapted: added a `:root` block that points the font variables at the bundled fonts |
| `app/layout.tsx`, `app/page.tsx`, `app/not-found.tsx`, `app/(app)/layout.tsx`, `app/(app)/error.tsx` | New |
| `app/(app)/roadmap/page.tsx` | New: "Planned for FYP-II" (descriptions only, nothing clickable) |
| `lib/utils.ts`, `lib/format.ts` | Verbatim / New |

### 2. Transaction input form
| File | Origin |
|---|---|
| `components/analysis/TransactionForm.tsx` | New: controlled inputs, generated ID and "Now" helpers |
| `app/(app)/analysis/page.tsx` | New |
| `lib/currency.ts` | Verbatim |

### 3. Input validation
| File | Origin |
|---|---|
| `lib/validation/transaction.ts` | New: strict zod schema shared by the form and the API |
| `lib/validation/auth.ts`, `lib/validation/fieldErrors.ts` | New |
| `components/auth/AuthForm.tsx` | New: field errors, `aria-invalid`, focus on the first invalid field |

## L2 — Application

### 4. Backend and core APIs
| File | Origin |
|---|---|
| `app/api/transactions/route.ts`, `app/api/transactions/[id]/route.ts` | New: GET list and POST analyse; GET one record |
| `app/api/analytics/route.ts`, `app/api/health/route.ts` | New |
| `app/api/auth/{sign-up,sign-in,sign-out,session}/route.ts` | New |
| `lib/server/http/responses.ts` | New: session check, JSON responses, error mapping (no internal detail leaks) |
| `lib/server/http/readJsonBody.ts` | Adapted from `lib/server/readJsonBody.ts` (moved; content unchanged) |
| `lib/server/http/requestGuard.ts` | Adapted from `lib/server/requestGuard.ts`: also allows Vercel's own deployment hostnames |
| `lib/server/transactions/ingest.ts` | Adapted from the main project's ingest path: per-user ownership instead of workspaces |
| `lib/server/transactions/explain.ts` | New |
| `proxy.ts` | New: sends signed-out page requests to sign-in and answers signed-out API requests with 401 |
| `next.config.ts` | New: security headers and CSP; `turbopack.root` set to this folder |

## L3 — Data

### 5. Database persistence
| File | Origin |
|---|---|
| `db/migrations/0001_fyp1_core.sql` | Adapted from `db/migrations/0001_core_identity_facts_assessments.sql` and `0004_runtime_role.sql`: users instead of workspaces; same append-only triggers and least-privilege role pattern |
| `lib/server/db/migrator.mjs` | Verbatim (checksummed, forward-only migrations) |
| `lib/server/db/migrator.d.mts`, `database.ts`, `embedded.ts`, `postgres.ts`, `index.ts` | New: embedded PostgreSQL (PGlite) locally; Neon when hosted |
| `lib/server/db/repository.ts` | New |
| `scripts/db-migrate.mjs` | New: hosted demo database only |

### 6. Basic authentication
| File | Origin |
|---|---|
| `lib/server/auth/password.ts` | New: scrypt password hashes |
| `lib/server/auth/session.ts` | New: random session token in an HttpOnly cookie; only its SHA-256 is stored |
| `lib/server/auth/throttle.ts` | New: locks an email for 15 minutes after 5 failures |
| `lib/server/auth/currentUser.ts` | New |
| `components/auth/AuthLayout.tsx`, `app/sign-in/page.tsx`, `app/sign-up/page.tsx` | New |

The main project uses Clerk for sign-in. This prototype uses built-in email and
password accounts instead, so it runs offline with no third-party account.

### 7. Frontend–backend–database integration
| File | Origin |
|---|---|
| `lib/client/api.ts`, `lib/client/useApi.ts`, `lib/client/types.ts` | New |
| `app/(app)/transactions/[id]/page.tsx` | New |

## L4 — Intelligence

### 8. Rules-based scoring (baseline v1.1)
| File | Origin |
|---|---|
| `lib/fraudAnalysis.ts` | **Verbatim** (scoring formula unchanged) |
| `lib/riskBands.ts` | **Verbatim** (Review ≥ 60, Block ≥ 85) |
| `lib/types.ts` | Verbatim |

### 9. Basic behavioural analysis (display only)
| File | Origin |
|---|---|
| `lib/behavioralBaseline.ts`, `lib/featureEngineering.ts` | Verbatim |
| `lib/server/transactions/explain.ts` (behaviour view, `usedInScore: false`) | New |
| `components/result/TransactionResult.tsx` (Behavioural context panel) | New |

### 10. Initial ML research
| File | Origin |
|---|---|
| `lib/research/evidence.ts` | New: figures transcribed exactly from `ml/reports/research-findings-v1.md` and `ml/reports/paysim-transformer-seeds-v1.md` |
| `app/(app)/research/page.tsx` | New |
| `tests/unit/researchEvidence.test.ts` | New: checks every figure against those reports when they are present |

No model is trained, loaded or run by this prototype.

## L5 — Output

### 11. Results, dashboard, history, analytics and initial testing
| File | Origin |
|---|---|
| `components/result/TransactionResult.tsx` | New |
| `app/(app)/dashboard/page.tsx`, `history/page.tsx`, `analytics/page.tsx` (+ `layout.tsx` for titles) | New |
| `components/history/TransactionTable.tsx` | New |
| `components/charts.tsx` | Adapted: chart axis label reads "transaction timestamp (UTC)" |
| `tests/server/journey.test.ts` (24 tests), `tests/server/database.test.ts` (3) | New: API journey against an in-memory database |
| `tests/unit/rulesParity.test.ts`, `validation.test.ts`, `researchEvidence.test.ts` | New |
| `tests/ui/forms.test.tsx` | New: form accessibility and validation |
| `vitest.config.mts`, `vitest.setup.ts`, `tests/support/*` | New |

## Bulk ingestion (branch `feat/fyp1-bulk-ingestion`)
All files in this section are new, except the adapted ones listed. See `BULK_INGESTION.md`.

| File | Origin |
|---|---|
| `db/migrations/0002_bulk_ingestion.sql` | New: API keys, batches, batch rows, audit events, rate-limit windows |
| `lib/ingestion/spec.ts`, `lib/ingestion/parse.ts` | New: field specification, templates, strict CSV/JSON parsing |
| `lib/server/ingestion/batches.ts`, `engine.ts`, `scheduler.ts`, `service.ts`, `rowFilters.ts` | New: staging, batch engine, scheduling, idempotent creation, filters |
| `lib/server/auth/apiKeys.ts`, `lib/server/audit.ts`, `lib/server/limits/rateLimit.ts` | New |
| `lib/server/http/readBoundedText.ts`, `lib/server/http/externalApi.ts` | New |
| `lib/server/transactions/ingest.ts` | Adapted: split into `pseudonymiseInput`, `prepareTransaction` and `persistPrepared`, so manual and bulk entry share one scoring path |
| `lib/server/db/repository.ts`, `lib/server/transactions/explain.ts` | Adapted: provenance kinds, bulk inserts, point-in-time history (`ingested_at ≤ assessment time`) |
| `lib/validation/transaction.ts` | Adapted: an unparseable timestamp reports one reason instead of three |
| `proxy.ts` | Adapted: `/api/v1/*` passes through to API-key authentication |
| `app/api/batches/**`, `app/api/batch-rows`, `app/api/api-keys/**`, `app/api/v1/batches/**` | New |
| `app/(app)/batches/**`, `suspicious/`, `integrations/`, `components/batches/*`, `lib/client/batches.ts` | New |
| `components/AppShell.tsx`, `app/(app)/roadmap/page.tsx`, `app/globals.css` | Adapted: navigation entries, roadmap wording, neutral status style |
| `tests/server/batches.test.ts` (31), `tests/unit/ingestionParse.test.ts` (32), `tests/support/fixtures.ts` | New. Fixtures are deterministic and synthetic. |
| `tests/perf/batchPerformance.perf.ts`, `vitest.perf.config.mts` | New: `npm run test:perf` |

## Project files
`package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `.env.example`,
`scripts/setup-env.mjs` are new. `postcss.config.mjs` and `eslint.config.mjs` are
verbatim. `AGENTS.md` is generated by `next dev`. `app/favicon.ico` is verbatim.

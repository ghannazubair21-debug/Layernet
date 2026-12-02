# Phase 7 — System QA and E2E Report v1

**Date:** 2026-11-29. **Scope:** whole-application QA after Phases 1–5 (auth, limits, Neon persistence, cases, Gemini case assistant, ML verification).

## 1. Results

| Check | Result |
|---|---|
| Vitest (unit + PGlite database suites) | **350 / 350** pass |
| TypeScript (`tsc --noEmit`) | Clean |
| ESLint (`app components lib e2e`) | Clean |
| Playwright E2E | **38 / 38** pass (11 journeys + 27 new quality checks) |
| ML tests (Python) | 103 / 103 (Phase 5 verification) |
| Production smoke, signed in (read-only) | All 9 product pages 200; signed-in APIs 200; 6/6 security headers set; no errors during the walk |

## 2. New: whole-app quality gate (`e2e/quality.spec.ts`)

For each product page (`/`, `/dashboard`, `/analysis`, `/history`, `/analytics`, `/benchmark`, `/cases`, `/settings`, `/health`):

- loads with a `main` landmark and **no page errors or console errors**;
- **no serious or critical WCAG 2.1 A/AA violations** found by axe (`@axe-core/playwright`, dev dependency), in **light and dark** colour schemes. Failures print each element, its colours and contrast ratio.

It runs in CI with the rest of the Playwright suite.

## 3. Defects found and fixed

| # | Defect | Where | Fix |
|---|---|---|---|
| Q1 | Status pill text below WCAG AA contrast in light mode: success 4.08:1, warning 3.91:1 (danger 4.41:1 on white, lower on tinted surfaces) | `.layernet-status--*` (Dashboard, Health, and anywhere pills appear) | New light-mode text shades `--success-text` `#1D6B48`, `--warning-text` `#82520D`, `--danger-text` `#A62F43` (≥ 4.9:1 on every light surface). Dots, borders, tints and the dark themes are unchanged (dark text tokens equal the base colours). |
| Q2 | "Open the benchmark →" link 4.43:1 on the rose tint | Home | Uses `--primary-hover` (5.81:1), underline on hover. |

Both were caught by the new gate; the Rose Quartz palette is otherwise unchanged.

## 4. Production smoke (read-only, 2026-11-29)

Signed in on `layernet.vercel.app`, GET requests only; nothing was created or changed.

- Pages: all 9 product pages returned 200 (0.6–2.1 s, first request cold).
- APIs: `/api/workspace`, `/api/cases`, `/api/transactions`, `/api/chat`, `/api/benchmark` returned 200.
- Headers on `/`: Content-Security-Policy, Strict-Transport-Security, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy all present.
- `/playground` and `/micro-interactions` return 404 in Production by design (`DEV_LABS_ENABLED`).

## 5. Coverage gap: signed-in browser journeys

> **Update 2026-12-03:** closed by PR #25 (`e2e/signed-in`, 51 tests, local runs only). It uses a throwaway Postgres in Docker on 127.0.0.1 and a separate Clerk test app, so neither the Production database nor LayerNet's own Clerk instance is touched. The text below is the original gap as recorded.

The E2E suite runs against the dev server in the auth **test-bypass** mode. That mode has no database session (DB-backed routes answer 503) and the app uses **local** records mode, so these journeys are **not exercised in a browser**:

- Cases: list, open, link, comment, assign, status moves, close and reopen;
- the Gemini case assistant;
- legacy localStorage import into the workspace;
- role-based controls (viewer/analyst/lead/admin).

They are covered below the browser: route integration suites on PGlite as the least-privilege runtime role (`records.routes.test.ts`, `caseAssist.route.test.ts`), component tests (`app/cases/__tests__`, `components/cases/__tests__`), and the manual signed-in verifications recorded in `DEPLOYMENT.md`.

Closing this gap safely needs, at minimum: a **separate Neon test branch** (local dev shares the Production database, so automated sign-in tests must never write to it) and a **Clerk test user** with Clerk testing tokens on the dev instance. Both are new resources/accounts and need the owner's approval.

## 6. Not changed

No test was disabled or weakened. No Production setting, environment variable or data was changed.

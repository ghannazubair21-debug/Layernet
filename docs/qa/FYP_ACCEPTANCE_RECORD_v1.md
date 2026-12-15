# LayerNet — FYP final acceptance record v1

**Date:** 2026-12-13. **Branch:** `feat/fyp-completion` (from `main` `ae8f0f6`; PR #38, merged into `main` on 2026-12-14 as `e1bf1e1` and deployed to Vercel Production; public production stays NO-GO). **Purpose:** Plan 9 / phase map §9: what was checked for final acceptance, how, and with what result. A row is accepted only with the evidence named in it. Earlier counts (462 Vitest, 51 signed-in Playwright) are historical; the counts below are from runs on this date.

## 1. Validation runs (2026-12-13, developer laptop)

| Check | Command | Result |
|---|---|---|
| Vitest (unit + PGlite database suites) | `npx vitest run` | **482 / 485** on the full run; the 3 failures were 5 s timeouts under load (2 benchmark page, 1 members client) and pass in isolation (3 files, 20 / 20). An earlier full run: 461 / 485 with 1 timeout and a worker crash while the evaluation ran in parallel. |
| TypeScript, validation config | `npm run typecheck` | Clean |
| TypeScript, full project | `npx tsc --noEmit` | Clean (`ml/artifacts` excluded: it holds the recovered rules copies) |
| ESLint | `npm run lint` | Clean (0 errors, 0 warnings) |
| Production build | `npx next build --webpack` | Success; `/invite` prerendered static. Webpack because Turbopack cannot resolve `next` through this worktree's linked `node_modules` |
| ML unit tests | `PYTHONPATH=ml/src:ml/tests python -m unittest discover -s ml/tests` | **134 run, OK (1 skipped)** |
| ML replay / evidence checks | PyTorch↔TypeScript parity fixtures (in the Vitest and ML suites); E5 recomputation | Pass: E5 confusion counts equal the source manifest; E2 full-coalition logits match stored test scores (max 2.38e-07) |
| Playwright, public | `IS_WEBPACK_TEST=1 npx playwright test` | **41 tests**: 35 passed on the first run; the 6 others timed out on first-visit compilation and passed on a serial rerun (`--last-failed --workers=1`, 6 / 6). Includes `/invite` page load and axe light and dark |
| Playwright, signed in | `IS_WEBPACK_TEST=1 npm run e2e:signed-in` (local throwaway Postgres in Docker, Clerk test app) | **56 tests**: final full run 55 / 56; the one failure (`06-isolation` switcher test, 401 instead of 403, a one-minute session token expiring mid-call; file unchanged on this branch) passed on rerun of that file (7 / 7). Members spec `09` 3 / 3. An earlier full run (laptop slept; 15.8 h) is not counted |

## 2. Acceptance against the owner's FYP completion scope

| Item | Evidence | Status |
|---|---|---|
| Documentation alignment | `PROJECT_PHASE_MAP_v1.md` (P-5, §9), `DECISION_REGISTER_v1.md` (DR-04, DR-06, DR-09, DR-10 status cells), `IMPLEMENTATION_PLAN.md` §18 note | Accepted (diff review; `research-findings-v1.md` left byte-identical because it is hash-pinned) |
| E5, E7, E4, E2 | `ml/reports/sparkov-fyp-evaluation-v1.md`, manifest `ml/artifacts/sparkov-fyp-evaluation-v1-run3/manifest.json` (status COMPLETE) | Accepted |
| E6 | same report; manifest `ml/artifacts/sparkov-runtime-latency-v1-run2/manifest.json` | Accepted |
| B4 members UI and `/invite` | component and client tests; `e2e/signed-in/09-members.signed-in.ts` (invite, accept, single use, role change, remove, rejoin, leave, last admin, axe light and dark) | Accepted (3 / 3 signed-in, 13 / 13 component, client and proxy tests pass) |
| B6 G6, G7, D5 notice | `lib/records/__tests__/recordsWording.test.tsx`; public and signed-in Playwright | Accepted |
| B6 G5 Production check | owner action | DONE 2026-12-15: owner signed in to Production (`3c6dce6`), Benchmark page checked read only; `docs/architecture/DEPLOYMENT.md` |
| Chapters 5 and 6, defence notes | `report/source/chapters_5_6.txt`, `report/drafts/defence-notes-v1.md` | Drafted; group review pending |

## 3. Deviations recorded during this work

D-012 (E6 run 1 interrupted by system sleep), D-013 (evaluation run 1 out of memory), D-014 (evaluation run 2 stopped; E2 batch size lowered).

Found and fixed during validation: `/invite` ignored a second link opened in the same tab (fragment-only change); it now listens for `hashchange` (unit test added). The full Vitest count above predates that test. See `ml/research/DEVIATION_LOG.md`.

## 4. Not accepted / outside this record

Public production stays **NO-GO** (DR-09). Manual group tasks — Turnitin, signatures, cover date — are not agent tasks.

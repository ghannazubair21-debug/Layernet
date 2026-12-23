# Performance and Production Readiness v1 (Phase 8)

**Date:** 2026-11-29. **Rule followed:** optimise from measurements, not guesses. **Public production remains NO-GO** (§4).

## 1. Measurements

### Client JavaScript per page

Method: for each product page, sum the `/_next/static/*.js` chunks its HTML references (raw bytes and gzip). "Before" was measured on live Production (`main` at `1f6e4ea`); "after" on a local production build of this branch, same method.

| Page | Before raw / gzip | After raw / gzip |
|---|---:|---:|
| `/` | 1,185,214 / 349,364 | 872,814 / 263,185 |
| `/dashboard` | 1,215,210 / 357,764 | 902,810 / 271,585 |
| `/analysis` | 1,201,220 / 354,264 | 888,820 / 268,085 |
| `/history` | 1,203,462 / 354,568 | 891,062 / 268,389 |
| `/analytics` | 1,203,831 / 355,144 | 891,431 / 268,965 |
| `/benchmark` | 1,198,830 / 353,439 | 886,430 / 267,260 |
| `/cases` | 1,200,863 / 354,541 | 888,463 / 268,362 |
| `/settings` | 1,205,247 / 355,208 | 892,847 / 269,029 |
| `/health` | 1,196,043 / 352,823 | 883,643 / 266,644 |

**≈ −312 KB raw / −86 KB gzip (−24 to −26%) on every page.** Gzip sizes are computed, not measured transfer (Vercel may use Brotli).

Cause: `AppShell` imported the assistant (`AIChat`) statically, so the AI SDK and zod (~316 KB raw, ~87 KB gzip, the largest chunk) shipped on every page, although the panel only mounts when opened. The remaining shared code is React DOM, Clerk and the Next.js runtime.

### Server and data (live Production, signed in)

| Item | Measured |
|---|---|
| Page TTFB (warm) | 100–190 ms; first cold request ~570 ms |
| Home LCP (cold) | ~2.6 s (one sample) |
| `/api/transactions?limit=500` | 460–630 ms, 7.4 KB for the current workspace |
| `/api/workspace`, `/api/cases` | ~460–500 ms |

### Re-checked items from the handover

| Item | Status |
|---|---|
| Static JS 1,079,868 bytes (older audit) | Now measured per page (table above); fixed the largest avoidable part |
| Local history unbounded | Signed-in mode reads the workspace from the server with a 500-row cap; local mode applies only to the dev E2E bypass |
| History filtering/sorting over the full list | Bounded by the same 500-row cap; not a measured bottleneck at current volume |
| Benchmark starts Python and loads models per request | True **locally only**. On Vercel there is no ML runtime; `/api/benchmark` reports "ML runtime is unavailable" honestly |
| `next/font/google` build failure on restricted networks | Not reproduced: `next build` passes locally and on Vercel |

## 2. Change in this phase

- `components/AppShell.tsx`: the assistant loads with `next/dynamic` (`ssr: false`) when first opened, with a "Loading assistant…" status.
- `lib/chatErrors.ts`: `describeChatError` moved out of `AIChat` so the case page can use it without importing the general chat (re-exported from `AIChat` for compatibility).

Validated: Vitest 350/350, `tsc` and eslint clean, Playwright 38/38 (the two responsive-layout tests timed out once while the dev server recompiled after a production build and passed on rerun).

## 3. Noted, not changed (no measured problem yet)

- Every full page load fetches `/api/transactions?limit=500` once (the sidebar and the page share one in-flight request). One database read per page load; worth revisiting when a workspace approaches the 500-row cap, together with pagination beyond 500.
- `/health` probes `/api/benchmark` on Vercel, which fails fast because there is no Python runtime.

## 4. Production readiness checklist

| Area | Status | Owner action needed |
|---|---|---|
| Least-privilege database role in Production | ✅ Done (Production reads only `LAYERNET_DATABASE_URL`, refuses the owner login) | — |
| Owner `DATABASE_URL` still in Production env | ⚠️ Open | Decide whether to remove it or limit the integration's environments |
| Authentication | ⚠️ Clerk **development** instance | A Clerk production instance needs a custom domain (may cost money) |
| Data retention (D5) | ⚠️ OPEN | Owner decision |
| Security headers (CSP, HSTS, XFO, nosniff, Referrer, Permissions) | ✅ Present on Production | — |
| Rate limits and concurrency (shared, database-backed) | ✅ Per user, per workspace, global | — |
| Gemini assistant | ✅ On, D7-compliant | Confirm the key's Google project has no billing (free tier) |
| Rollback | ✅ `vercel rollback`; documented in `DEPLOYMENT.md` | — |
| Automatic deploy on merge to `main` | ⚠️ On | Decide whether merges should go live automatically |
| Signed-in browser E2E | ⚠️ Gap (see `docs/qa/PHASE7_QA_REPORT_v1.md`) | Approve a Neon test branch and a Clerk test user |
| Accessibility and page-error gate | ✅ In CI (axe, light and dark) | — |
| Error monitoring / alerting | ⚠️ None beyond Vercel function logs | Choose a free option if wanted (any new service needs approval) |
| Database backups / restore | ⚠️ Not verified | Confirm the Neon plan's restore window in the Neon console |
| Product ML model | ⛔ Not integrated (no satisfiable contract; B1, B2 open) | Dataset and target-entity decisions |

**Verdict:** suitable for continued private use by the owner's workspace. **Public production: NO-GO** until at least the Clerk production instance, D5, and the owner-credential cleanup are resolved.

## 5. Update 2026-12-23: load and Lighthouse on the version of PR #44

Setup: production build and `next start` on one laptop (Ryzen 5 7430U, 7.4 GB), throwaway local Postgres, separate Clerk test app, one signed-in admin, 620 made-up records in 12 accounts. For the measurement only, a temporary copy of the code allowed the local test database in a production build; the repository still refuses it. Times include Clerk's session check but no internet or Neon delay, so they are not production figures.

| Request | n | At once | p50 | p95 | Rate |
|---|---:|---:|---:|---:|---:|
| `POST /api/transactions` (scored) | 20 | 1 | 350 ms | 595 ms | 2.8/s |
| `POST /api/transactions/upload`, 25 rows (scored) | 24 | 1 | 2.9 s | 3.2 s | 0.4/s |
| `GET /api/transactions?limit=500` | 20 | 1 | 249 ms | 306 ms | 4.0/s |
| `GET /api/transactions?limit=500` | 60 | 10 | 1.5 s | 3.5 s | 6.2/s |
| `GET /api/review-queue` | 100 | 10 | 398 ms | 543 ms | 26/s |
| `GET /api/workspace` | 100 | 10 | 78 ms | 94 ms | 127/s |
| `GET /api/cases` (no cases stored) | 100 | 10 | 76 ms | 102 ms | 124/s |

All requests succeeded. This was a short test from one browser, not a stress test.

**Defect found and fixed.** The 500-record list was 3.4 MB. With 32 earlier transactions per record and 36-character IDs it would reach about 4.5 MB, the response limit of a Vercel function, and History, Dashboard and Analytics would stop loading. Lists now send only the five strongest earlier transactions, the most any screen shows (`forList` in `lib/assessmentView.ts`): 2.1 MB for the same data. The stored assessment and `GET /api/transactions/[id]` keep the full evidence.

Lighthouse 13.9.1, signed in, one run per cell:

| Page | Performance desktop / mobile | Accessibility | Best practices | SEO |
|---|---:|---:|---:|---:|
| `/` | 100 / 93 | 100 | 77 | 100 |
| `/dashboard` | 95 / 91 | 100 | 77 | 100 |
| `/history` | 92 / 84 | 100 | 77 | 100 |
| `/review-queue` | 89 / 96 | 100 | 77 | 100 |
| `/upload` | 100 / 95 | 100 | 77 | 100 |

Best practices loses points for third-party cookies and browser issues; Clerk's development sign-in sets cookies from its own domain. Layout shift on desktop is above the 0.1 guideline on History (0.177) and Dashboard (0.132), when saved records replace the loading placeholder. Not changed.

# LayerNet: Full System Test Report (white box, gray box, black box)

**Date:** 2026-12-15. **Code under test:** `main` at `916f0e7` (PR #39), branch `qa/full-system-test`. **Environment:** Windows 11 laptop, Node 24, Python 3.12 virtual environment, Docker Postgres for the signed-in suite, Clerk test application; Vercel Production (`https://layernet.vercel.app`) for read-only probes only.

**Result:** every test passes. No application defect was found. Two development-only dependency advisories are open (§6). Public production stays **NO-GO** (DR-09); nothing here changes that decision.

## 1. Summary

| Level | What was tested | Tool | Result |
|---|---|---|---|
| White box | Units, components, database layer, API routes with full knowledge of the code | Vitest (jsdom, PGlite) with V8 coverage | **529 / 529** passed (51 files); 78.4 % lines, 65.0 % branches |
| White box | Static checks | `tsc` (both configs), ESLint | Clean |
| White box | Machine-learning code | Python `unittest` | **134 run, OK** (1 skipped) |
| White box | Dependencies | `npm audit` | Production dependencies: 0 advisories; development tools: 2 (§6) |
| Gray box | Signed-in browser journeys with knowledge of roles, schema and API: real Clerk sessions, throwaway Postgres | Playwright signed-in suite | **56 / 56** passed (22.9 min), first full run |
| Black box | Public pages and journeys, accessibility (axe, light and dark) | Playwright public suite | **41 / 41** passed (33 in the parallel run; the 8 page-load timeouts passed when rerun one at a time) |
| Black box | New: boundary values, scored path, hostile input, search, persistence, 404 | Playwright `e2e/blackbox.spec.ts` | **12 / 12** passed |
| Black box | Deployed system, signed out, read only | `curl` against Production | 16 pages, 25 API calls, headers, CORS: all as expected |

## 2. White-box testing

**Method.** Tests written with knowledge of the code: each branch of a function is driven on purpose (statement and branch coverage), with the database replaced by an in-process PostgreSQL (PGlite) running the real migrations under the restricted application role.

**Coverage gap found and closed.** The first coverage run showed two security-relevant server files with **0 %** coverage, because every route test replaces them:

| File | Role | Before | After |
|---|---|---|---|
| `lib/server/auth/requestAccess.ts` | Signs in the caller and checks the permission in the chosen workspace on every API request | 0 % | 100 % lines, 95.7 % branches |
| `app/api/model/score/route.ts` | Dev-only stateless model scoring | 0 % | 100 % lines, 91.2 % branches |

New tests (43):

- `lib/server/auth/__tests__/requestAccess.test.ts` (24): unconfigured server fails closed (503); the test bypass is ignored in a production build and refused for any non-loopback host (including `127.0.0.1.evil.example`); no session or no issuer gives 401; a malformed workspace id (including an SQL-injection string) gives 400 before any database lookup; the permission matrix per role (viewer, analyst, lead, admin); another workspace's id gives the access error's 404; database outage gives 503; an unexpected error returns a generic 503 and the log line holds only the error name, never its message (a fake connection string was checked not to leak).
- `app/api/model/score/__tests__/route.test.ts` (19): cross-site request refused (403) before sign-in is checked; real signed-in sessions get 404; body over 256 KiB gives 413; malformed JSON 400; unknown keys, negative amount, lower-case currency, timestamp without offset, empty id, over 1,000 history rows give 422; PKR, Refund and unsupported channels are not scored and the reason is returned; a missing account reference is refused; an eligible purchase is scored in [0, 1] with the decision matching the frozen thresholds in the served bundle; history uses only earlier, eligible transactions of the same account (other accounts, later rows and the same id are excluded); scoring is deterministic.

**Coverage by area (after):**

| Area | Lines | Branches |
|---|---|---|
| `lib/server` (auth, database, limits, services) | 93.4 % | 87.9 % |
| `app/api` (17 route files) | 92.0 % | 79.7 % |
| `lib/ml` (Transformer runtime, explanation) | 97.4 % | 80.8 % |
| `lib/records`, `lib/domain` | 98.7 %, 98.6 % | 86.2 %, 94.9 % |
| `components` | 57.9 % | 53.9 % |
| `app` pages | 53.1 % | 37.8 % |

Pages and components have lower unit coverage by design: they are tested end to end by the two Playwright suites (§3, §4), which unit coverage does not count. The History page has no unit test at all; it is exercised by four public and several signed-in browser tests.

**Static analysis.** `tsc --noEmit` with `tsconfig.validation.json` and with `tsconfig.json`: no errors. ESLint on the whole project: no problems.

**ML code.** `PYTHONPATH=ml/src;ml/tests python -m unittest discover -s ml/tests`: 134 tests, OK, 1 skipped (34.5 s).

## 3. Gray-box testing

**Method.** Browser tests that use real sign-in (Clerk test application, five test users: viewer, analyst, lead, admin, and an outsider from another workspace) and knowledge of the internal design: the tests call protected API routes directly per role, read the throwaway database to check what was stored, and check database rules (append-only audit, immutable facts and assessments) at the SQL level. The database is a disposable local PostgreSQL in Docker, seeded per run and removed afterwards; the real database is never touched.

| File | Tests | What it shows |
|---|---|---|
| `01-sign-in` | 3 | Landing page public, every API refuses without sign-in (401), sign-in survives a reload and sign-out ends it, a forged or unsigned session cookie is refused |
| `02-records` | 4 | Scored on the server, saved and kept after a reload; duplicate refused, also when two saves race; client-sent scores, bad input and other origins refused; members of a workspace see the same record |
| `03-import` | 3 | Legacy import only when asked and only once; only an admin can import; a damaged record is skipped without hiding readable ones |
| `04-cases` | 4 | Full case life cycle as a lead with a permanent history; case from a History record; other members' changes appear with their name; server keeps case rules when buttons are bypassed |
| `05-roles` | 7 | Each role sees only its controls; a viewer's save is refused with a reason; no role can edit or delete a record or history entry; per-role API matrix |
| `06-isolation` | 7 | First sign-in gets a private workspace; another workspace's records cannot be read, requested by id or pulled into a case; the same transaction ID can exist in two workspaces; the switcher moves a member without anything crossing over |
| `07-assistant` | 4 | Without a key the assistant refuses and records nothing; a viewer cannot use it; only ticked data is sent (faked reply); a provider failure is explained and can be retried |
| `08-quality` | 12 | Accessibility (axe) and layout of signed-in screens |
| `09-members` | 3 | Invite (link shown once), accept, role change, remove, leave, used link refused |
| database and safety checks | 9 | Run-time checks of the throwaway database and test safety rules |

Result: **56 / 56 passed** in one full run (22.9 min). The Clerk "FAPI request failed" lines in the log come from browser contexts closing at teardown, not from tests.

## 4. Black-box testing

**Method.** The application is driven only through its pages and public HTTP interface, without using knowledge of the code: equivalence partitioning and boundary-value analysis on inputs, scenario (use-case) tests, hostile input, and accessibility scans.

### 4.1 Public Playwright suite (41 tests)

Primary journeys (analysis validation and focus, currency capture, history dialog, legacy records shown as UNKNOWN currency, theme persistence, benchmark validation/loading/cancel/retry, assistant modal and failures), responsive layouts at mobile and tablet widths, mobile navigation drawer, skip link, and axe scans in light and dark themes on every public page. **41 / 41 passed**: 33 in the parallel run; 8 timed out while the development server compiled pages for the first time and all 8 passed when rerun one at a time (the same behaviour as the 2026-12-14 validation; not an application defect).

### 4.2 New black-box spec `e2e/blackbox.spec.ts` (12 tests, 12 passed)

| Technique | Case | Expected | Result |
|---|---|---|---|
| Boundary value | Amount 0 | Error, `aria-invalid`, focus on Amount, not saved | Pass |
| Equivalence (invalid) | Amount −5; amount empty | Same | Pass |
| Boundary value | Amount 0.01 (smallest valid) | Saved | Pass |
| Equivalence (invalid) | Whitespace-only ID and location | Both "required" errors, focus on ID | Pass |
| Error recovery | Fix amount and resubmit | Error cleared, saved | Pass |
| Use case UC-01 | Eligible USD Purchase on Web with an earlier POS purchase of the same account | Model score, decision (Clear/Review/Block), explanation listing the earlier transaction | Pass |
| Equivalence (outside model contract) | USD Refund | Saved, "Model score unavailable", no decision | Pass |
| Hostile input (XSS) | `<img onerror>` as ID, `<script>` as location | Shown as text in History and the details dialog; no script run, no image element, no dialog | Pass |
| Robustness | 123-character transaction ID | Saved; History has no horizontal overflow | Pass |
| Functional | History search by ID, by location (case-insensitive), no match; reload | Only matching rows; records persist after reload | Pass |
| Error handling | Unknown page | HTTP 404 | Pass |

### 4.3 Deployed system (Production, read only, signed out)

Only unauthenticated requests were sent; no data was created or changed.

| Check | Result |
|---|---|
| Public pages `/`, `/sign-in`, `/sign-up`, `/invite` | 200 |
| Protected pages (dashboard, analysis, history, cases, case detail, analytics, benchmark, settings, health, playground, micro-interactions) and unknown paths | 307 to `/sign-in?redirect_url=…` |
| All 17 API route files, every method (25 calls, including PUT and an unknown API path) | 401 `{"error":"Sign in required."}`, no internal detail |
| Cross-origin POST (`Origin: https://evil.example`) | 401 |
| Security headers on `/` | `Strict-Transport-Security` (2 years, preload), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation off), CSP with `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, plus a stricter report-only CSP |
| CORS on the API | No `Access-Control-Allow-Origin` header (browsers block cross-site reads). Cached static pages carry Vercel's default `*`, which exposes only public HTML |
| Deploy of `916f0e7` | Vercel Production: success |

The signed-in Production check (G5) still needs the owner's sign-in and is not part of this record.

## 5. Defects

| # | Found by | Description | Status |
|---|---|---|---|
| — | All levels | No application defect found in this run | — |
| T-1 | White box | Two security-relevant server files had no unit test of their own (coverage 0 %) | Closed: 43 tests added (§2) |

The earlier defect from the 2026-12-14 validation (the invitation page ignored a second link opened in the same tab) stays fixed: `09-members` passed.

## 6. Open observations (not defects)

1. **Development-tool dependency advisories.** `npm audit` reports `cross-spawn` 7.0.6 (critical: command injection on Windows when spawning batch files) and `minimatch` 11.0.9 (low), both transitive development dependencies; neither is in the production bundle (`npm audit --omit=dev`: 0). Fix: `npm audit fix`, which updates `package-lock.json` only; to be done in its own change.
2. **Parallel cold start.** With several Playwright workers, the development server's first compile of a page can exceed the 30 s test timeout. Serial reruns pass. A CI runner or a production build does not show this.
3. **Production uses the Clerk development instance** (`*.clerk.accounts.dev` in the CSP). Known and accepted: Clerk production is excluded by the owner (2026-12-13), and public production is NO-GO.

## 7. How to repeat

```
npx vitest run --coverage            # white box (needs @vitest/coverage-v8)
npx tsc --noEmit --project tsconfig.validation.json && npx tsc --noEmit && npx eslint .
PYTHONPATH="ml/src;ml/tests" ml/.venv/Scripts/python -m unittest discover -s ml/tests
IS_WEBPACK_TEST=1 npm run e2e:signed-in   # gray box (Docker, .env.e2e.local)
IS_WEBPACK_TEST=1 npx playwright test     # black box (public + blackbox.spec.ts)
```

`IS_WEBPACK_TEST=1` is needed only in a git worktree whose `node_modules` is linked (Turbopack cannot resolve `next` through the link). The coverage provider `@vitest/coverage-v8` is not in `package.json`; for this run it was installed outside the project and linked temporarily.

# LayerNet: Progress Report After the Last Audit

**Date:** 2026-12-16. **State of `main`:** `84de5f1` (PR #42), deployed to Vercel Production (`https://layernet.vercel.app`). **Public production:** still **NO-GO** (DR-09).

**The last audit** is the owner's post-audit review of `main` at `ae8f0f6` on 2026-12-13 ("Post-Audit Implementation Roadmap & Execution"). It listed the tasks left for the FYP in `docs/PROJECT_PHASE_MAP_v1.md` §9. This report covers:

1. a short summary of what existed before that audit (§1);
2. everything done after it, PR by PR (§2 and §3);
3. everything still pending, grouped by who must act (§4).

## Summary in one table

| Area | Status on 2026-12-16 |
|---|---|
| Application (engineering scope) | **Complete.** All planned features built, tested and deployed |
| Machine learning | **Complete for the FYP.** Transformer served; evaluations E2 to E7 done. R-16 partial, R-17 and P-6 blocked, E1 and E3 excluded (by decision, not by omission) |
| Testing | **Complete.** Full white-, gray- and black-box run passed; no defect open |
| Usability | Wording and form simplified (PR #42). CSV upload and a review queue are proposed, not built |
| Report (thesis) | Chapters 4 and 5 re-drafted, Chapters 5 and 6 drafted, defence notes drafted. **Final report not assembled; group review pending** |
| Group tasks | Turnitin, signatures, cover date: **pending (manual)** |
| Public launch | **NO-GO** by decision; four blockers listed in §4.5 |

## 1. Before the audit (summary)

By 2026-12-13 (`main` `ae8f0f6`, PRs #1 to #37) LayerNet already had:

- **Application:** Next.js 16 web app with Clerk sign-in, a Neon Postgres database (migrations 0001 to 0006, 12 tables) and 17 API route files. Analysis form, History, Cases with notes, Dashboard, Analytics, Settings, Health, AI assistant (Gemini, general questions only) and a ULB Benchmark page that replays the older XGBoost and Random Forest models.
- **Security:** every page and API protected by sign-in (fails closed when sign-in is not configured); roles viewer, analyst, lead and admin per workspace; append-only audit events; facts and assessments cannot be edited; origin checks, size and rate limits; strict security headers.
- **Scoring:** the account-history Transformer trained on Sparkov (synthetic card data) became the only scoring engine (owner decision 2026-12-09; PRs #31 to #33). It scores USD purchases on Web or POS and needs the account's earlier transactions. Each score comes with exact Shapley explanations.
- **Milestone B, part 1:** workspace switcher (B1, PR #28), invitation and member database layer (B2, PR #36, migration 0006) and member routes (B3, PR #37).
- **Report material:** Transformer-era diagrams and screenshots (PR #34).

The audit found the following still open: documentation alignment (A), evaluations E2 to E7, the members screen (B4), notices and wording (B6), the signed-in Production check (G5), a full validation run, Chapters 5 and 6 with the acceptance record, and the group tasks.

## 2. Work done after the audit

| Date | PR / item | What was done | Evidence |
|---|---|---|---|
| 2026-12-13 to 12-14 | **PR #38** (`e1bf1e1`) | **A:** decision register, phase map and implementation plan brought in line with the owner's decisions. **B4:** members panel in Settings and the `/invite` page (invite with a one-time link, accept, change role, remove, leave, last-admin guard). **B6:** signed-in pages no longer say "this browser"; notice when a list stops at 500 records; demonstration-data notice in the footer. **E2 to E7** evaluations (below). Chapters 5 and 6 and defence notes drafted. Acceptance record written | `docs/qa/FYP_ACCEPTANCE_RECORD_v1.md`, `ml/reports/sparkov-fyp-evaluation-v1.md` |
| 2026-12-14 | Defect found and fixed in PR #38 | `/invite` ignored a second invitation link opened in the same tab; it now reacts to the change | Unit test; signed-in test `09-members` |
| 2026-12-14 | **PR #39** (`916f0e7`) | Status lines updated: PR #38 merged and deployed, task A completed | `FYP_ACCEPTANCE_RECORD_v1.md`, `PROJECT_PHASE_MAP_v1.md` |
| 2026-12-14 | Report drafts (not in Git) | Chapter 4 (17 pages) and Chapter 5 (6 pages, Tables 5.1 to 5.7) re-drafted from the 12-Dec Word report; Figures 4.2, 4.12, 4.13 and the ERD (4.14) redrawn with current counts | `report/drafts/chapters-4-5-2026-12-14/` (main checkout) |
| 2026-12-15 | **PR #40** (`3c6dce6`) | **Full system test** (white, gray and black box). Found two security-relevant files without their own tests and added 43 tests; added 12 black-box browser tests | `docs/qa/FULL_SYSTEM_TEST_REPORT_v1.md` |
| 2026-12-15 | **G5, PR #41** (`5aa3ea6`) | Owner signed in to Production and checked the Benchmark page without uploading anything; recorded | `docs/architecture/DEPLOYMENT.md` (G5 section) |
| 2026-12-15 | New-user review | Walked the system as a first-time analyst, from web search to every screen. Main findings: transactions typed one by one; first transaction usually not scored (PKR default, account marked optional); research words everywhere; three names for one decision | `docs/qa/NEW_USER_UX_REVIEW_v1.md` |
| 2026-12-16 | **PR #42** (`84de5f1`) | **Plain language and a simpler form** (review items 1 to 3): Account ID required, USD preselected, Location and Device optional; result explained in words with the research detail under "Technical details"; Clear / Review / Block everywhere; local time in History; signed-out home page with Sign in and Create an account buttons | Same review, §6; CI passed; Production checked |

### Evaluation results added after the audit (E2 to E7, Sparkov test period)

| # | Question | Result |
|---|---|---|
| E5 | How many alerts at the frozen thresholds? | Counts recomputed from row scores equal the training manifest (555,719 test transactions, 2,145 fraud) |
| E7 | Is performance stable month by month? | All 7 months (June to December 2020) have at least 30 fraud cases and are reported with intervals; no trend is claimed |
| E6 | How fast is scoring in the app? | p50 and p95 latency measured for history lengths 1 to 32 |
| E4 | Is the model better than the old rules engine? | Test AP 0.869 (Transformer) vs 0.045 (rules); difference 0.824, 95 % interval [0.805, 0.839] |
| E2 | Are the explanations faithful to the model? | Shapley order beats random order on deletion and insertion curves; model output reproduced to 2.4e-7 |

All numbers are on synthetic data (Sparkov) and say nothing about real bank traffic.

## 3. Test status (latest runs)

| Suite | Result | Date |
|---|---|---|
| Unit and database tests (Vitest) | **531 / 531** | 2026-12-16 |
| Public browser tests (Playwright, incl. accessibility light and dark) | **53 / 53** | 2026-12-16 |
| Signed-in browser tests (real Clerk sessions, Docker Postgres) | **56 / 56** | 2026-12-15 (before PR #42; see §4.4) |
| Python ML tests | 134 OK, 1 skipped | 2026-12-15 |
| Type checks and lint | Clean | 2026-12-16 |
| GitHub CI on PR #42 | All checks passed | 2026-12-16 |
| Production, signed out (read only) | Home 200; protected pages redirect to sign-in; API 401; new home text live | 2026-12-16 |

Open defects: **none.**

## 4. Still pending

### 4.1 Owner actions (only the owner can do these)

| # | Item | Why | Effort |
|---|---|---|---|
| O-1 | Rename the Clerk application from "clerk-apricot-desert" to "LayerNet" (Clerk dashboard) | The sign-in box shows the random name, which looks wrong to a new user | 2 minutes |
| O-2 | Decide whether merges should still deploy Production automatically (Vercel setting) | Every merge to `main` goes live at once | Decision |
| O-3 | Decide whether to remove the owner `DATABASE_URL` from the Production environment | Hardening; the code does not read it | Decision |
| O-4 | Open decisions in the register: DR-03 (dataset for new research), DR-05 (counterparty column), DR-07 (signed-in tests in CI), DR-08 (currency in scoring), DR-09 (public production) | They gate the blocked research and the public launch | Decisions; none is needed to finish the FYP |

### 4.2 Report and group tasks

| # | Item | Status |
|---|---|---|
| R-1 | Assemble the final report (Chapters 1 to 6) from the drafts | **Not started.** Drafts: Chapters 4 and 5 (`report/drafts/chapters-4-5-2026-12-14/`), Chapters 5 and 6 (`report/source/chapters_5_6.txt`), defence notes (`report/drafts/defence-notes-v1.md`) |
| R-2 | Add the work after 2026-12-14 to the report: full system test (Chapter 5 testing), new-user review and plain-language changes (Chapter 4 or 5), new screenshots of the simplified screens | Not started; the screenshots in `report/figures/screens/` show the old wording |
| R-3 | Group review of Chapters 5 and 6 and the defence notes | Pending (group) |
| R-4 | Turnitin check, signatures, cover date | Pending (manual, group) |

### 4.3 Engineering improvements (proposed, not required for the FYP)

| # | Item | Size | Note |
|---|---|---|---|
| U-1 | **CSV upload of transactions**, scored on the server, so analysts do not type transactions one by one | Medium to large | New way to write data: needs the same permissions, limits, audit events and tests as the records API |
| U-2 | **"To review" queue** as the analyst's home page; menu cut from 11 items to about 6 | Medium | Builds on U-1 |
| U-3 | Allow Clerk's bot-protection checks in the security policy (CSP blocks them on ports such as 8443) | Small | Browser console shows the blocked requests on the sign-in page |
| U-4 | Public `robots.txt` (it currently redirects to sign-in) | Small | `noindex` suits a NO-GO demonstration |
| U-5 | `npm audit fix` for two development-only advisories (`cross-spawn`, `minimatch`) | Small | Lockfile only; production dependencies have 0 advisories |
| U-6 | Hide the dev-only "Component Lab" link from the menu in local test mode | Small | Already hidden in production builds |

### 4.4 Verification still owed

| # | Item | Why |
|---|---|---|
| V-1 | Run the signed-in browser suite (`npm run e2e:signed-in`, about 23 minutes) on the current `main` | PR #42 changed two of its files (new form labels, Account ID required). CI and the public suite passed, but the signed-in suite has not run on this change |

### 4.5 Blocking public production (NO-GO stays)

From `docs/architecture/DEPLOYMENT.md`:

1. Clerk production instance needs a custom domain (Clerk does not allow `*.vercel.app`); a domain may cost money. Excluded by the owner for the FYP.
2. D5 data retention: open (demonstration data only, teardown planned for 31 July 2027).
3. Owner database credentials still present in the Production environment (O-3).
4. Automatic deploy on every merge (O-2).

### 4.6 Research items that stay open (by design)

| Item | Status | Reason |
|---|---|---|
| R-16 history ablation | PARTIAL | The paired interval includes zero, so no difference is claimed; a rerun would be a new preregistered experiment |
| R-17 temporal robustness, P-6 new training | BLOCKED | Needs a qualified dataset not yet seen by the model (DR-03) |
| E1, E3 | Excluded by the owner (2026-12-13) | E1 needs DR-03 |

### 4.7 Excluded by the owner (2026-12-13), listed so nothing is forgotten

B5 export, case-outcome labels, monitoring dashboard, other model families, LIME, PKR scoring, bank integrations, Clerk production, public launch. These go in the report as limitations or future work, not as missing work.

## 5. Suggested order for the remaining work

1. **V-1** signed-in test run on `main` (agent, about 30 minutes).
2. **O-1** rename the Clerk application (owner, 2 minutes).
3. **R-1 and R-2** assemble the final report, with new screenshots (agent and group).
4. **R-3 and R-4** group review, Turnitin, signatures (group).
5. Optional, if time allows before submission: U-3 to U-6 (small), then U-1 and U-2.

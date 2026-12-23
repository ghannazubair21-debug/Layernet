# Final verification and checklist, 22 December 2026

Version tested: branch `feat/csv-upload-review-queue`, uncommitted, based on `main` at `84de5f1`. Everything ran on one laptop against throwaway databases and a separate Clerk test application. Production was not touched and not retested.

## 1. Results

| Check | Result | Note |
|---|---|---|
| Vitest | 583/583 | One full run gave 560 passed: the setup of `members.routes.test.ts` (23 tests) passed the 10-second limit on the loaded laptop. That file then passed alone, 23/23 |
| Database adapter check | 22/22 | First run failed because the test expected only four migrations, also on `main`. It now compares with `db/migrations` |
| Type check and ESLint | no errors | The first type check failed because it included the new screenshot script; `report` is now excluded in `tsconfig.json` |
| Production build | passed | First run failed for the same reason as the type check |
| Python research tests | 133 passed, 1 skipped | |
| Evidence hashes | 55 match, 18 recorded only | No mismatch |
| Public browser suite | 60/60 | Full run 59/60: one Dashboard load timed out; it then passed 4 of 4 repeats |
| Signed-in suite, this version | 63/63 | Run one file at a time. After it, wording on Dashboard and Analytics changed; only those two page tests were repeated, 2/2 |
| Signed-in suite, `main` | 56/56 | Counting reruns: 04-cases ran out of memory once, 05-roles hit a temporary network certificate error once |

Limits: no uninterrupted full signed-in run was possible with 7.4 GB of memory. No load test and no external penetration test were done.

**Update 2026-12-23:** the live check found that History, Dashboard and Analytics fail with 422 for a workspace holding rules scores saved before migration 0005. The cause is a read check that has been in `main` since PR #31. PR #44 fixes it and adds a test with such scores. After the fix: Vitest 585/585, type check, lint and build passed, signed-in files 02, 03 and 10 passed 10/10; the other signed-in files were not repeated. The deployed site had the defect until PR #44 was merged later that day.

**Final run 2026-12-23** on the version that also limits list size (`forList`) and keeps CI failure traces. Each suite ran once and passed without a rerun: type check and lint; Vitest 586/586; Python 134 run, 1 skipped; database adapter 22/22; production build; public browser suite 60/60; signed-in suite 63/63 (one file at a time); `npm audit --omit=dev` 0. An earlier signed-in run the same day failed once in `09-members`: the accessibility scan ran during the 0.2-second colour fade after a switch to dark mode. The settled contrast is 8.2:1, and the scan now waits for the fade. Load and Lighthouse results: `docs/architecture/PERFORMANCE_AND_READINESS_v1.md` section 5.

**Live check 2026-12-23, after the merge of PR #44** (`b9232e6`, https://layernet.vercel.app, owner signed in): History, Dashboard and Analytics loaded all 11 stored records, eight of them old rules scores. A 12-row file of made-up transactions was then uploaded: one row left out for a wrong amount, 7 Clear, 2 Block (0.906 and 0.879), 2 not scored with the reason. The workspace held 22 records afterwards, and the review queue listed the two Block rows first, above two old rules records. Scores were identical to a local run of the same file. Without a login the API routes tried answered 401. Not repeated on the live site: opening a case, member changes and other roles. Also seen: the browser console reports that the content security policy blocks Clerk's extra device probes on other ports; sign-in works.

## 2. Checklist

The percentage is the number of completed items divided by all items listed for the area. It counts items; it does not weigh their size.

| # | Area | Completed | % |
|---|---|---|---|
| 1 | Frontend and Backend | 3 of 4 | 75% |
| 2 | Database and APIs | 4 of 4 | 100% |
| 3 | Machine Learning / Transformer | 4 of 4 | 100% |
| 4 | CSV Upload and Review Queue | 5 of 5 | 100% |
| 5 | Research and Experiments | 6 of 7 | 86% |
| 6 | Testing and Validation | 5 of 5 | 100% |
| 7 | Security and Deployment | 3 of 6 | 50% |
| 8 | Thesis Chapters 1 to 6 | 3 of 4 | 75% |
| 9 | Screenshots and Diagrams | 3 of 3 | 100% |
| 10 | Defence Preparation | 1 of 2 | 50% |
| 11 | Remaining Manual / Group Tasks | 0 of 3 | 0% |
| 12 | Future Scope | 1 of 1 | 100% |
| | **All** | **38 of 48** | **79%** |

### 1. Frontend and Backend

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | All product pages and 19 API route files build and load | section 1 | - |
| Completed | Sign-in, workspaces, four roles, members, invitations, cases | signed-in suite, files 01 to 09 | - |
| Completed | Plain wording; Dashboard and Analytics now name the right storage place | `e2e/signed-in/08-quality.signed-in.ts` | - |
| Pending | Clerk application name shown to users is not LayerNet | Clerk dashboard | User renames it |

### 2. Database and APIs

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Migrations 0001 to 0006 live | `docs/architecture/DATABASE.md` | - |
| Completed | Migration 0007 written and tested on throwaway databases | `db/migrations/0007_csv_upload_provenance.sql`, `npm run e2e:db-check` 22/22 | - |
| Completed | Append-only audit, workspace isolation and grants tested | Vitest database tests | - |
| Completed | Migration 0007 live since 2026-12-22, after a local rehearsal and a snapshot | `docs/architecture/DATABASE.md` | - |

### 3. Machine Learning / Transformer

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Served Transformer trained, frozen and exported | `ml/reports/sparkov-account-transformer-v1.md` | - |
| Completed | Exact Shapley and history explanations | `ml/reports/sparkov-fyp-evaluation-v1.md` | - |
| Completed | TypeScript and PyTorch parity | Vitest parity test | - |
| Completed | ULB models replay on the Benchmark page | `report/figures/screens/benchmark-results_dec2026d.png` | - |

### 4. CSV Upload and Review Queue

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | File check, messages for bad rows, limits | `lib/csv/transactionCsv.ts`, `e2e/csv-upload.spec.ts` | - |
| Completed | Server route: sign-in, role, validation, one audit event per batch | `app/api/transactions/upload/route.ts` and its tests | - |
| Completed | Real Transformer scoring; rows outside the contract get no score | `report/figures/screens/upload-result_dec2026d.png` | - |
| Completed | Review queue and case creation | `e2e/signed-in/10-upload-queue.signed-in.ts` 3/3 | - |
| Completed | Released and checked on the deployed site, 2026-12-23 | section 1, live check | - |

### 5. Research and Experiments

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | R-10 to R-15, Sparkov study and additional evaluation | `docs/PROJECT_PHASE_MAP_v1.md` | - |
| Completed | Open questions Q2, Q3, Q4 (and Q6 for Sparkov only) | `ml/reports/open-question-diagnostics-v1.md` | - |
| Completed | Evidence hashes checked: 55 match, 0 mismatch, 18 recorded only | `ml/research/tools/verify_evidence.py` | - |
| Completed | Repeat of the R-16 question with 30 new seeds (R-16 itself stays PARTIAL, RD-06) | `ml/reports/paysim-sgd-seeds-v2.md` | - |
| Completed | Q1 (more seeds) and Q7 (attention analysis) | `ml/reports/paysim-sgd-seeds-v2.md`, `ml/reports/paysim-transformer-attention-v1.md` | - |
| Completed | R-17 and P-6 on the Handbook simulator | `ml/reports/handbook-account-transformer-v1.md` | - |
| Blocked | Q5: real data with entity history | `ml/research/OPEN_RESEARCH_QUESTIONS.md` | A suitable real dataset |

### 6. Testing and Validation

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Unit, component, route and database tests | section 1 | - |
| Completed | Research code tests | section 1 | - |
| Completed | Public browser suite | section 1 | - |
| Completed | Signed-in browser suite on main and on this version | section 1 | - |
| Completed | Type check, lint, production build | section 1 | - |

### 7. Security and Deployment

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Server-side permission matrix and isolation tests | signed-in file 05, Vitest | - |
| Completed | No known vulnerability in production packages | `npm audit --omit=dev`: 0 | - |
| Completed | Internal deployment of main (`84de5f1`) | Vercel; not rechecked today | - |
| Blocked | Remove the unused database owner login from Production | decision 1 | User approval |
| Blocked | Deployment rule for main | decision 2 | User decision |
| Blocked | Data retention rule | decision 3 | User decision |

### 8. Thesis Chapters 1 to 6

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Chapters 1 to 6 in one file, 78 PDF pages | `report/output/LayerNet_FYP_Report_Chapters1-6_2026-12-23b` (.docx, .doc, .pdf) | - |
| Completed | Contents, lists, numbering, captions, cross-references | refreshed in Word; checked in the PDF | - |
| Completed | All 40 references are cited | checked in the PDF | - |
| Pending | Final read by the group and supervisor | - | Group |

### 9. Screenshots and Diagrams

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Nine screenshots of the running application | `report/figures/screens/*_dec2026d.png` | - |
| Completed | Use case, layers, component, deployment and data model diagrams | `report/diagrams/out/*_dec2026d.png`, `fig4_14_erd_dec2026c.png` | - |
| Completed | New diagrams: Transformer model, CSV to case workflow | `report/diagrams/out/fig4_x_*_dec2026d.png` | - |

### 10. Defence Preparation

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Defence notes with questions and answers | `report/drafts/defence-notes-v1.md` | - |
| Pending | Demonstration rehearsal | - | Group |

### 11. Remaining Manual / Group Tasks

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Pending | Turnitin report | - | Department |
| Pending | Signatures | - | Committee and group |
| Pending | Cover date (now November 2026) | - | Group |

### 12. Future Scope

| Status | Item | Evidence | Remaining |
|---|---|---|---|
| Completed | Thesis Section 6.3 and project document; nothing implemented | `docs/FUTURE_SCOPE_v1.md` | - |

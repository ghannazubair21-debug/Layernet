# LayerNet Phase Map v1

**Date:** 2026-12-01. **Basis:** phase-continuity audit at `main` `5d9aebd`. **Purpose:** LayerNet has used several phase numberings, and one number means different work in each. This file maps them. It renumbers no historical record and authorizes no work.

**Update 2026-12-03 (`main` `ce846de`):** P-7 signed-in browser tests added by PR #25; P-1A, P-3 and P-7 rows, §6 and §7 updated. No other status changed.

**Update 2026-12-13 (`main` `ae8f0f6`):** P-5 is COMPLETE: the owner chose the account-history Transformer as the only scoring engine on 2026-12-09 (see `DECISION_REGISTER_v1.md`), and PRs #31–#33 integrated it (`docs/ml/MODEL_SERVING_CONTRACT_v2.md`). P-6 and R-17 stay BLOCKED: the Sparkov study is a separate, owner-chosen experiment and does not qualify a dataset under DR-03. P-1A: member, invitation and role APIs exist (PRs #36, #37, migration 0006 applied 2026-12-13); the UI is B4. §9 holds the FYP completion plan. The earlier text is kept unchanged as the historical record. `ml/reports/research-findings-v1.md` (hash-pinned, so not edited) says the application does not serve the trained models: that remains true of the ULB and PaySim models; since 2026-12-11 the application serves only the separate Sparkov account-history Transformer.

## 1. Numberings

| Prefix used here | Roadmap | Phases | Source |
|---|---|---|---|
| **R** | Research roadmap, October 2026 | 1–17, plus 7A, 13A, 13B, 13C | Owner's phase prompts in local Codex session logs (not in this repository); outputs in `ml/`; `ml/research/EXPERIMENT_REGISTRY.md` |
| **P** | Full-System Engineering Execution Authorization (Claude handover) | 0, 1A, 1B, 2–8 | Owner's prompt in local session records (not in this repository); PRs #11–#23 |
| **Plan** | Root `IMPLEMENTATION_PLAN.md` | 0–9 | Root file; its status table is out of date. The R-13C and R-14 prompts place it outside the research roadmap |
| **Audit** | `docs/audit-document-pack-2026-11-10/IMPLEMENTATION_PLAN.md` (audit dated 2026-11-25) | A–H | That file |

"Phase 12", "Phase 16" and "Phase 17" in existing documents mean **R**-12, R-16 and R-17. "Phase 5", "Phase 7" and "Phase 8" in documents dated 2026-11-29 mean **P**-5, P-7 and P-8. The P roadmap never had Phases 9–17.

Collisions: number 14 was used for two R prompts (assessment, then export). `ml/README.md` is titled "Phase 2" of the research pipeline. "P2" in `docs/ml/` is a priority label; P2-1 is the seed replication, not P-2.

## 2. Status rules

COMPLETE: deliverables exist and evidence was checked. PARTIAL: some deliverables exist. NOT STARTED. BLOCKED: documented blocker. SUPERSEDED: replaced, with evidence.

"Hash" below means files re-hashed on 2026-12-01 and found in their own manifest. That shows the files are intact since the manifest was written. It does not show how or when a run was performed.

## 3. Research roadmap (R)

| Phase | Objective | Status | Evidence | Missing |
|---|---|---|---|---|
| R-1 | Foundation and research integrity | COMPLETE | `DATASET_STRATEGY.md`, `contracts.py`, `test_research_contracts.py` (`45dd436`) | No separate phase report |
| R-2 | Dataset intake and validation | COMPLETE | `data.py`, `ieee_data.py` and tests (`45dd436`) | No IEEE-CIS run exists |
| R-3 | Research-ready ML foundation | COMPLETE | `pipeline.py`, `preprocessing.py`, `evaluation.py` (`45dd436`) | No separate phase report |
| R-4 | ULB XGBoost | COMPLETE | `xgboost-v1`, hash 1/1 | Run date and commit not recorded |
| R-5 | ULB Random Forest | COMPLETE | `random-forest-v1`, hash 1/1 | Same |
| R-6 | ULB Isolation Forest | COMPLETE | `isolation-forest-v1`, hash 1/1 | Same |
| R-7A | Leakage-safe selectors | COMPLETE | `ensemble-selectors-v1`, hash 3/3 | Same |
| R-7 | ULB ensemble | COMPLETE | `ensemble-v1`, hash 1/1 | Same |
| R-8 | ULB temporal feasibility | BLOCKED (closed: not suitable) | `DATASET_STRATEGY.md`: no entity identifier | Nothing to finish; R-9 took the PaySim route |
| R-9 | PaySim access and feasibility | COMPLETE | `DATASET_STRATEGY.md` (v2, CC BY-SA 4.0, archive `f7eef9ff…`) | No separate phase report |
| R-10 | Causal sequence contract | COMPLETE | `paysim-sequence-contract-v1.json`, hash `acfd3223…` checked | — |
| R-11 | Sequence loader and materializer | COMPLETE | `paysim-sequence-materialization-v1.json`, `test_paysim_data.py` | — |
| R-12 | Temporal experiment | COMPLETE | `docs/ml/PHASE12_B1_VERIFICATION_v1.md` | No training log, source snapshot or original predictions (D-004) |
| R-13A | Read-only repository audit | SUPERSEDED | Prompt only; no repository artifact. Later: evidence inventory, audit pack, PR #9 | Original output not in the repository |
| R-13B | Metric replay | COMPLETE | `paysim-temporal-reproduction-v1.md` (PASS), `test_paysim_replay.py` | — |
| R-13C | Dataset strategy consistency | COMPLETE | `DATASET_STRATEGY.md` replay section (`91b751b`) | No separate phase report |
| R-14 | Row-level prediction export | COMPLETE | `paysim-temporal-prediction-export-v1.md`, export manifest, `test_paysim_prediction_export.py` | No standalone test log |
| R-15 | Evidence consolidation | COMPLETE | `research-findings-v1.md`, `research-evidence-inventory-v1.md`, `thesis-writing-notes-v1.md` | — |
| R-16 | History ablation | PARTIAL | Three artifact folders, D-001 to D-003; paired interval includes zero. Replay folder hash 4/6: `results.md` and `thesis-notes.md` have no recorded hash | Stays PARTIAL (RD-06). A rerun would be a new preregistered experiment |
| R-17 | Temporal robustness replication | COMPLETE (2026-12-23; was BLOCKED) | `ml/reports/handbook-account-transformer-v1.md`: the history finding repeated on an unused simulated dataset | Real data (Q5) |
| P2-1 | Transformer seed replication (outside the sequence) | COMPLETE | `paysim-transformer-seeds-v1`, hash 3/3; D-005; interval includes zero | — |

R-12 depended on R-9, R-10 and R-11. The owner's R-12 prompt (2026-10-04) lists them as complete, and their outputs are in `45dd436`.

## 4. Handover roadmap (P)

Every merged PR from #5 to #23 shows no failed check.

| Phase | Objective | Status | Evidence | Missing |
|---|---|---|---|---|
| P-0 | Repository reassessment | PARTIAL | Session records only | No committed report |
| P-1A | Clerk authentication and authorization | COMPLETE | PR #11; signed-in browser tests PR #25; member and invitation API PRs #36, #37 | Clerk **development** instance; members UI is B4 (§9) |
| P-1B | Upstash shared limits | SUPERSEDED | Postgres limiter, owner decision 2026-11-28 (`AUTH_AND_LIMITS.md`), PR #11 | — |
| P-2 | Neon persistence | COMPLETE | PRs #10, #12, #13, #15, #16 | Retention (D5) open; backups not verified |
| P-3 | Legacy import and frontend integration | COMPLETE | PRs #14, #17; signed-in import test PR #25 | — |
| P-4 | Authenticated Gemini | COMPLETE | PRs #18, #19 | Owner's free-tier billing check |
| P-5 | ML verification **and Transformer integration** | COMPLETE (2026-12-13 update; was PARTIAL) | PRs #20, #23 (verification); PRs #31–#33 (Sparkov account-history Transformer, only scoring engine, contract v2) | Model scores only USD Purchase transactions on Web, POS or no channel; trained and evaluated on synthetic data only |
| P-6 | Research and training when qualified | COMPLETE (2026-12-23; was BLOCKED) | Same study as R-17. The live model was not replaced | Real data (Q5) |
| P-7 | Complete system QA and E2E | COMPLETE (signed-in suite local only) | PR #21, `docs/qa/PHASE7_QA_REPORT_v1.md`; PR #25: `npm run e2e:signed-in`, 51 tests at PR #25 (56 with the members spec, 2026-12-14), five users, throwaway local Postgres and a separate Clerk test app | Signed-in suite does not run in CI (would need secrets in this public repository; owner decision) |
| P-8 | Performance, deployment, production readiness | PARTIAL | PR #22, `docs/architecture/PERFORMANCE_AND_READINESS_v1.md` | Performance done; public production is NO-GO |

## 5. Other plans

- **Plan 0–9:** later work overlaps Plan 1–8 under other numbers, but its own exit criteria were not checked one by one, so no status is assigned here. Plan 9 (final acceptance): NOT STARTED; no acceptance record found.
- **Audit A–E and H:** overlap PRs #5–#22; acceptance criteria not checked one by one. Audit F and G: BLOCKED with R-17.

## 6. Tests observed

| Suite | Result | Where |
|---|---|---|
| ML (`unittest`) | 103 run, 103 passed | Local, 2026-12-01 |
| ML (`unittest`) | 103 run: 101 passed, 2 skipped (no artifacts; Windows only) | CI, PR #23, 2026-11-29 |
| Vitest | 350 passed | CI, PR #23 |
| Playwright | 38 passed | CI, PR #23 |
| Vitest | 366 passed (41 files) | CI, PR #25 |
| Playwright | 38 passed | CI, PR #25 |
| Playwright, signed in | 51 passed | Local, PR #25 (not run in CI) |

## 7. Execution order from here

1. ~~P-7 remainder: signed-in E2E~~ Done in PR #25 with a throwaway local Postgres and a separate Clerk test app instead of a Neon test branch.
2. P-8 owner items: Clerk production instance, D5, owner `DATABASE_URL` in Production, deploy-on-merge, monitoring, backups.
3. ~~R-17 / P-6 gate~~ Done on 2026-12-23 with the Handbook simulator (DR-03).
4. P-5 remainder: integration, only if an input contract becomes satisfiable.
5. Plan 9: final acceptance and thesis.

Items 1 and 2 do not depend on item 3. R-9 to R-15 need no rework.

## 8. Limits of this audit

- Roadmap wording for R and P comes from local session logs, which are not versioned here.
- Phases 1–7, 8 and 9 have no per-phase completion report; their status rests on outputs, tests and later records.
- CI results show the tests that exist pass. They do not cover the gaps listed above.

## 9. FYP completion plan (2026-12-13)

**Basis:** owner's "Post-Audit Implementation Roadmap & Execution" prompt, audit of `main` `ae8f0f6`, branch `feat/fyp-completion`. Status words: **Completed**, **Pending (ready)**, **Pending (dependent)**, **Blocked**, **Optional**, **Excluded**. A task is Completed only with the validation evidence named in its row. Experiment numbers E2–E7 follow the audit; E1 and E3 are excluded (E1 needs DR-03).

| Task | Dependency | Exact acceptance criteria | Validation method | Status |
|---|---|---|---|---|
| A. Documentation alignment | Owner decisions already recorded | Phase map P-5 and decision register DR-04, DR-06, DR-09, DR-10 match the decisions recorded on 2026-12-09 and 2026-12-11; the root `IMPLEMENTATION_PLAN.md` §18 points to this table; no new owner decision invented | Diff review against `DECISION_REGISTER_v1.md` updates and PRs #31–#37 | Completed 2026-12-13: `DECISION_REGISTER_v1.md` update of 2026-12-13 (DR-04, DR-06, DR-09, DR-10), phase map 2026-12-13 update, `IMPLEMENTATION_PLAN.md` §18 note; merged in PR #38 (`e1bf1e1`) |
| E5. Operating point | Frozen Sparkov test scores (`ml/artifacts/sparkov-account-transformer-v1/test-scores.npz`), frozen thresholds | FPR, alerts per 1,000, prevalence, precision and recall at the frozen Review and Block thresholds; confusion counts recomputed from row scores equal the manifest's; no threshold chosen on test | Runner asserts equality with manifest counts; report rendered from the manifest | Completed 2026-12-13: counts equal the source manifest; `ml/reports/sparkov-fyp-evaluation-v1.md` (run 3) |
| E7. Monthly stability | Same scores plus event times reloaded from the hashed Sparkov files | Test AP per calendar month (Jun–Dec 2020) for the served model, with rows, fraud count, prevalence and an account-bootstrap interval; months with too few positives marked unsupported; no retraining | Labels reloaded from CSV must equal `test-labels.npz` row for row | Completed 2026-12-13: all 7 months supported (≥ 30 fraud); same report |
| E6. Runtime latency | `lib/ml` TypeScript runtime and the served bundle | p50 and p95 for the forward pass and for score-and-explain at history lengths 1–32; warm-up, repetitions, Node version and hardware recorded; inference only | `vitest.ml-latency.config.mts` writes a manifest; rerun reproduces within noise | Completed 2026-12-13: run 2 (run 1 interrupted, D-012); same report |
| E4. Retired rules engine vs ML | Rules engine recovered from git (`4a73959~1`: `lib/fraudAnalysis.ts`, `lib/riskBands.ts`, `lib/currency.ts`); its inputs (amount, type, channel, UTC hour) exist in Sparkov | The exact recovered TypeScript computes every validation and test score (blob hashes pinned); historical 60/85 thresholds plus one validation-only max-F1 threshold; test AP and the Transformer difference with the study's account bootstrap; never restored to the application | Runner checks recovered blob SHA-1s; protocol frozen before test scoring | Completed 2026-12-13: rules AP 0.045 vs 0.869; validation threshold 36 frozen before test; same report |
| E2. Explanation faithfulness | Served model weights (seed 42) and reference token | Deletion and insertion curves over the 5 explanation players (amount, time of day, day of week, channel, account history) ordered by exact Shapley vs random orders (exact expectation over all 120 orders and one seeded draw); masking identical to serving; full test set; account-bootstrap interval; no analyst-usefulness claim | Full-coalition logits must reproduce stored test scores | Completed 2026-12-13: parity 2.4e-7; same report (D-013, D-014) |
| B4. Members UI and `/invite` | B3 routes (PR #37) | View members, invite (link shown once), invitation status and revoke, accept, role change, remove, leave, last-admin and no-workspace states; loading, empty, success and error states; responsive; no new endpoints | Vitest component tests; axe on both screens; signed-in E2E for invite, accept, role change, remove, leave | Completed 2026-12-14: signed-in `09-members` 3 / 3; `docs/qa/FYP_ACCEPTANCE_RECORD_v1.md` |
| B6. G5–G7 and notices | Milestone B §5 | G7 wording correct when signed in; G6 500-record notice wherever a list is capped; demonstration/synthetic-data notice (D5) | Vitest; public Playwright | Completed 2026-12-14 (G6, G7, D5); G5 is the owner row below |
| B6. G5 Production check | Owner signs in to Production | Signed-in read-only benchmark check recorded in `DEPLOYMENT.md` | Owner performs it; cannot be done by the agent (no Production credentials) | Completed 2026-12-15: owner's signed-in, read-only check on `3c6dce6`, recorded in `docs/architecture/DEPLOYMENT.md` |
| Validation suite | All code tasks | Full Vitest, typecheck, ESLint, production build, ML unit tests and replay checks, public Playwright, axe on new screens; signed-in Playwright if `.env.e2e.local` and the local test database are available | Commands and counts recorded in §6 | Completed 2026-12-14: counts and reruns in `docs/qa/FYP_ACCEPTANCE_RECORD_v1.md` §1 |
| Chapters 5 and 6, acceptance record, defence notes | E2–E7, validation | Every number traceable to a manifest or test log; ULB, PaySim and Sparkov separate; synthetic data stated; no claim that the Transformer beats XGBoost; Pakistan only as future work | Cross-check table of numbers against manifests | Drafted 2026-12-14 (`report/source/chapters_5_6.txt`, `report/drafts/defence-notes-v1.md`); group review pending |
| Group tasks: Turnitin, signatures, cover date | People | Done by the group | Not an agent task | Blocked (manual) |
| E1, E3, B5 export, case-outcome labels, monitoring dashboard, other model families, LIME, PKR scoring, bank integrations, Clerk production, public launch | — | — | — | Excluded by the owner (2026-12-13) |

## 10. Final development (2026-12-22)

**Basis:** owner's "Final Development & FYP Completion" prompt, `main` `84de5f1`, branch `feat/csv-upload-review-queue` (not merged).

| Task | Status | Evidence or blocker |
|---|---|---|
| CSV upload and review queue | Built and tested on the branch | `docs/architecture/DATABASE.md` (2026-12-22). Release needs owner approval to apply migration 0007 and to merge |
| Open research questions Q2 to Q4 | Answered from saved artifacts | `ml/reports/open-question-diagnostics-v1.md` |
| R-16 | Stays PARTIAL (RD-06) | Repeated on 2026-12-23 with 30 new seeds as a new experiment: history helps on this split (`ml/reports/paysim-sgd-seeds-v2.md`) |
| R-17, P-6 | Completed 2026-12-23 (DR-03 decided the same day) | `ml/reports/handbook-account-transformer-v1.md` |
| Future scope | Written, nothing built | `docs/FUTURE_SCOPE_v1.md`, thesis Section 6.3 |

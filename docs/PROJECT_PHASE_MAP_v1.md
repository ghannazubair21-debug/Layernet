# LayerNet Phase Map v1

**Date:** 2026-12-01. **Basis:** phase-continuity audit at `main` `5d9aebd`. **Purpose:** LayerNet has used several phase numberings, and one number means different work in each. This file maps them. It renumbers no historical record and authorizes no work.

**Update 2026-12-03 (`main` `ce846de`):** P-7 signed-in browser tests added by PR #25; P-1A, P-3 and P-7 rows, §6 and §7 updated. No other status changed.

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
| R-17 | Temporal robustness replication | BLOCKED | Every PaySim period is already exposed; CreditTransAct not qualified | Qualified unexposed dataset (B2/M1) |
| P2-1 | Transformer seed replication (outside the sequence) | COMPLETE | `paysim-transformer-seeds-v1`, hash 3/3; D-005; interval includes zero | — |

R-12 depended on R-9, R-10 and R-11. The owner's R-12 prompt (2026-10-04) lists them as complete, and their outputs are in `45dd436`.

## 4. Handover roadmap (P)

Every merged PR from #5 to #23 shows no failed check.

| Phase | Objective | Status | Evidence | Missing |
|---|---|---|---|---|
| P-0 | Repository reassessment | PARTIAL | Session records only | No committed report |
| P-1A | Clerk authentication and authorization | COMPLETE | PR #11; signed-in browser tests PR #25 | Clerk **development** instance; no UI or API to invite members or change roles |
| P-1B | Upstash shared limits | SUPERSEDED | Postgres limiter, owner decision 2026-11-28 (`AUTH_AND_LIMITS.md`), PR #11 | — |
| P-2 | Neon persistence | COMPLETE | PRs #10, #12, #13, #15, #16 | Retention (D5) open; backups not verified |
| P-3 | Legacy import and frontend integration | COMPLETE | PRs #14, #17; signed-in import test PR #25 | — |
| P-4 | Authenticated Gemini | COMPLETE | PRs #18, #19 | Owner's free-tier billing check |
| P-5 | ML verification **and Transformer integration** | PARTIAL | PRs #20, #23 (verification only) | Integration: no model input contract can be satisfied (RD-09) |
| P-6 | Research and training when qualified | BLOCKED | Same gate as R-17 | Qualified dataset |
| P-7 | Complete system QA and E2E | COMPLETE (signed-in suite local only) | PR #21, `docs/qa/PHASE7_QA_REPORT_v1.md`; PR #25: `npm run e2e:signed-in`, 51 tests, five users, throwaway local Postgres and a separate Clerk test app | Signed-in suite does not run in CI (would need secrets in this public repository; owner decision) |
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
3. R-17 / P-6 gate: owner chooses a dataset; qualify provenance, chronology, labels and leakage; then preregister; then run. Each step needs approval.
4. P-5 remainder: integration, only if an input contract becomes satisfiable.
5. Plan 9: final acceptance and thesis.

Items 1 and 2 do not depend on item 3. R-9 to R-15 need no rework.

## 8. Limits of this audit

- Roadmap wording for R and P comes from local session logs, which are not versioned here.
- Phases 1–7, 8 and 9 have no per-phase completion report; their status rests on outputs, tests and later records.
- CI results show the tests that exist pass. They do not cover the gaps listed above.

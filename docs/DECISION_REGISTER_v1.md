# LayerNet Decision Register v1

**Date:** 2026-12-03. **Basis:** strategic planning review at `main` `ce846de`. **Purpose:** lists the owner decisions that gate the remaining work. An entry is **OPEN** until the owner decides; a recommendation is the reviewer's and authorizes nothing. When the owner decides, record the date, the choice and the PR that carries it out.

**Update 2026-12-03:** the owner selected DR-01 (option a) and DR-02 (export only), selected R3 for D5 with a provisional planning teardown date of 31 July 2027 (manual, subject to final evaluation and explicit reconfirmation) and a 30-day invitation prune period, and approved the Milestone B design choices A2–A12 as recommended. DR-11 added. Details: `docs/MILESTONE_B_PLAN_v1.md`.

**Update 2026-12-09 (conveyed by the handover session; recorded on branch `feat/transformer-primary`, not merged):** the owner chose to make a trained account-history Transformer the primary and only engine for new assessments (affects DR-04: exported weights evaluated in a Node route, but **primary rather than shadow**; DR-06: history is now a model input). For data, the owner chose the Sparkov simulated card dataset and will download it (relates to DR-03; the Handbook simulator / BankSim options were not taken). DR-10 (thesis framing) is now inconsistent with this branch and still needs an owner decision. Details: `docs/ml/MODEL_SERVING_CONTRACT_v2.md`.

Data-contract decisions D1–D10 stay in `docs/architecture/DATA_CONTRACT_v1.md`. Research decisions D-001 to D-007 and RD-xx stay in `ml/research/`.

| ID | Decision | Options | Recommendation | Effect of deferring | Status |
|---|---|---|---|---|---|
| DR-01 | Member and role management | a) Invite and role-change UI and API, audited; b) Clerk Organizations; c) keep one admin per workspace and document it | a | Roles exist (`lib/server/auth/access.ts`) but only the first-sign-in admin can be created without seeding the database | **SELECTED 2026-12-03: a.** Single-use invitation links; design in `MILESTONE_B_PLAN_v1.md` §3. PRs B1–B4 |
| DR-02 | Hard delete (D6) and export (D8) | Build both; export only; document as future work | Build both, admin-only, audited | The data contract stays partly unimplemented | **SELECTED 2026-12-03: export only** (D8, admin/lead CSV and JSON, PR B5). D6 hard deletion deferred until retention and audit preservation are decided |
| DR-03 | Dataset for new research (R-17, P-6) | Fraud Detection Handbook simulator, regenerated locally from its GPL-3.0 code; BankSim (CC BY-NC-SA 4.0); IBM TabFormer; none | Handbook simulator, BankSim as backup | R-17 and P-6 stay BLOCKED | OPEN |
| DR-04 | Hosting a model for shadow scoring | Exported weights in a route (ONNX or TypeScript); separate Python service; offline batch | Exported weights in a route, shadow mode only | No research-to-application bridge | OPEN |
| DR-05 | Counterparty column in `transaction_facts` | Add now; add with DR-03 work; never | Decide together with DR-03 | Recipient history stays impossible in the app | OPEN |
| DR-06 | Behavioural intelligence | A) context only (current); B) validated score contribution; C) model input; D) hybrid | A now, D once a shadow model exists | None: A is current behaviour | OPEN |
| DR-07 | Signed-in E2E in CI | Run in CI with a separate Clerk test app; keep local only | Not before `main` is protected | Signed-in suite stays local only | OPEN |
| DR-08 | Currency in scoring | A) per-currency reference amount (rules v2); B) FX conversion; C) currency-blind, disclosed (current) | C for the FYP | Disclosed limitation stays (`CURRENCY_HANDLING_v1.md`) | OPEN |
| DR-09 | Public production | Stay internal; go public after the `DEPLOYMENT.md` blockers are closed | Stay internal for the FYP | No public users | OPEN |
| DR-10 | Thesis framing of the Transformer | Offline research contribution, not in live scoring; claim integration | Offline research contribution; title unchanged | Risk of an examiner challenge if wording drifts | OPEN |
| DR-11 | Gap handling in Milestone B | Fix all; fix the mandatory ones and document the rest | G9 switcher, G7 wording, G6 truncation notice and G5 live check mandatory; G8 import rollback and G10 CI secrets documented as limitations | Thesis screenshots and totals stay misleading | **APPROVED 2026-12-03 as recommended** |

# Phase 12 Artifact Verification — B1 Resolved (v1)

**Date:** 2026-11-29. **Scope:** read-only verification of `ml/artifacts/paysim-temporal-v1` (Phase 12) after the owner restored read access. **Nothing was trained, regenerated, moved, overwritten or deleted.** This report adds to, and does not edit, `P2_VERIFICATION_v2.md` and `P2_ML_INTEGRATION_PLAN_v1.md`; where those list B1 as open, this report supersedes that status.

## 1. Answer

| Question | Answer |
|---|---|
| Is B1 resolved? | **Yes.** The folder and all its files are readable. |
| Is the Phase 12 artifact set verified? | **Yes**, by its actual files: SHA-256 hashes, manifest cross-references, metrics recomputed from the exported predictions, and model loading. |
| Is a model integrated into the product? | **No.** Unchanged: no satisfiable data contract (B2, M1 open). |
| Is Phase 17 training unblocked? | **No.** Still blocked until dataset provenance, chronology, labels and leakage checks qualify. Phase 16 stays PARTIAL. |

## 2. Access

- The owner took ownership and granted read access in an elevated PowerShell (Claude did not change any ACL).
- Observed ACL (read-only `icacls`): owner `ghann`, `ghann:(OI)(CI)(RX)`, `SYSTEM:(F)`, `Administrators:(F)`, inheritance disabled. Read and execute only; the verification did not need or use write access.
- The folder is git-ignored (`/ml/artifacts/`); no artifact is committed.

## 3. Files and hashes

Six files, none missing, none unexpected.

| File | Bytes | SHA-256 | Check |
|---|---:|---|---|
| `manifest.json` | 14,948 | `5d0189b4…ef64b20` | Matches the Phase 14 export report |
| `current_only_control.joblib` | 1,527 | `8c3dd169…72c8ad85` | Matches the Phase 13B replay report and `manifest.json` |
| `temporal_sgd_baseline.joblib` | 2,967 | `eaa89c5f…0da47dfb` | Matches the Phase 13B replay report and `manifest.json` |
| `temporal_transformer.pt` | 45,044 | `e20d084e…dd639a312` | Matches the Phase 13B replay report and `manifest.json` |
| `test-predictions-v1.csv.gz` | 63,212,730 | `b38d0712…cb064df9` | Matches the Phase 14 export report |
| `test-predictions-v1.manifest.json` | 8,682 | `e6d26b13…d5ea041` | **No independent record exists**; checked indirectly (§4) |

- The dataset archive hash in `manifest.json` (`f7eef9ff…b596613d`) matches the verified PaySim archive.
- The sequence contract `ml/reports/paysim-sequence-contract-v1.json` matches the hash recorded in the export manifest (`acfd3223…`).

## 4. Manifests and prediction export

- Both manifests parse as valid JSON. The export manifest cites `manifest.json` by its matching hash.
- `manifest.json`: status `completed`, seed 42, 6,362,620 source rows, chronological split by step — train 1–281, validation 282–355, test 356–743.
- Export: 817,649 rows (= manifest), 16 columns in the manifest's order, unique `row_key`, every row in the test split and within steps 356–743, 4,250 fraud labels (= manifest), every row cites the verified dataset archive.
- For each model, the threshold column equals the frozen threshold chosen on **validation**, and the prediction column equals `score >= threshold` on every row.
- The export manifest states the predictions are **regenerated**, not the originally retained predictions, and that the export ran from commit `efc584e` with uncommitted changes. The match in §5 shows the regenerated scores reproduce the recorded metrics exactly.

## 5. Metrics recomputed

Recomputed from the export with scikit-learn (`precision_recall_curve` + `auc`, `average_precision_score`, `roc_auc_score`), independently of `layernet_ml.evaluation`, and compared with `manifest.json` `test_metrics`.

| Model | PR-AUC | Average precision | ROC-AUC | TP / FP / FN / TN |
|---|---:|---:|---:|---|
| `current_only_control` | 0.03357 | 0.03861 | 0.83557 | 3,073 / 108,575 / 1,177 / 704,824 |
| `temporal_baseline` | 0.07961 | 0.08040 | 0.86737 | 2,397 / 15,566 / 1,853 / 797,833 |
| `temporal_transformer` | 0.14760 | 0.14579 | 0.89408 | 2,376 / 12,360 / 1,874 / 801,039 |

All values match the manifest: real-valued metrics within 3.1e-16, counts identical.

## 6. Models load

- `current_only_control.joblib` and `temporal_sgd_baseline.joblib` load as `SGDClassifier`.
- `temporal_transformer.pt` loads with `torch.load(..., weights_only=True)`: 17 tensors, 9,409 parameters.

## 7. Limits of these results

- Synthetic PaySim data, one seed, one chronological split. **Not real-world fraud performance.**
- Test fraud prevalence (0.52%) is about 5.8× validation prevalence (0.09%); do not compare metrics across splits.
- No uncertainty intervals were computed here; no significance claim is made about differences between models.
- Verification confirms the artifacts are intact and internally consistent. It does not qualify the dataset for Phase 17 or any model for product use.

## 8. Method

Two read-only scripts, run with the project venv in isolated mode (`python -I`) from outside the repository: one hashes every file and compares against the recorded hashes and every 64-hex value in `manifest.json`; the other checks the export structure, recomputes metrics, and loads the models. Both open files for reading only. Result of each: **PASS**.

## 9. Blocker status

| ID | Status |
|---|---|
| B1 | **Resolved** (this report) |
| B2, M1 | Open: dataset and target-entity decisions (owner) |
| D5 | Open: retention (owner) |

**Correction, 2026-12-01:** section 3 first attributed hashes to a "Phase 13A" record, which does not exist. The source labels now name the Phase 13B and Phase 14 reports. No hash or result changed.

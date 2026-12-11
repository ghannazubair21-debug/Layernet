# Preregistration — Sparkov Account-History Transformer v1

**Experiment ID:** `sparkov-account-transformer-v1`
**Frozen:** 2026-12-09, before the dataset was on disk and before any training, scoring or test access.
Configuration file: `ml/reports/sparkov-account-transformer-config-v1.json`
Configuration SHA-256 (exact file bytes): `ad8733fa4f147a368e9e257b9f62615f536b3aac7a77c7d2b709317d8051eeb3`
The runner refuses to start unless that file equals `frozen_configuration()` in `ml/src/layernet_ml/sparkov_experiment.py`; the manifest records the SHA-256 of this document, the configuration and every source file.

## Why this experiment

LayerNet's new assessments come only from a trained model. The earlier PaySim work could not support an *account-history* model: of 6,362,620 PaySim rows, 6,353,307 senders are unique and only 9,298 repeat (at most 3 times), so there are no sender histories. The Sparkov simulated card dataset (Kaggle `kartik2112/fraud-detection`, files `fraudTrain.csv` and `fraudTest.csv`) has repeated card numbers with full transaction timelines. The repository owner chose it and downloads it themselves; its source and licence are recorded in `ml/research/DATASET_REGISTER.md` only after checking the Kaggle page.

## Questions

1. **Primary:** on the chronologically later test file, does the account-history Transformer reach higher test Average Precision than gradient boosting on hand-crafted history aggregates (`xgboost_history`)?
2. **Ablation:** does the Transformer's account history help it, compared with the same architecture with history masked out (`transformer_no_history`)?
3. **Serving:** how well calibrated is the served model after validation-fitted Platt scaling, and what precision and recall do its review and block thresholds give on test?

It does **not** test performance on real bank traffic, other currencies or transaction types, or any data outside this synthetic simulation.

## Data and input contract (fixed)

- Columns read: `trans_date_trans_time`, `cc_num`, `category`, `amt`, `is_fraud`, `trans_num`. Names, addresses, merchants, coordinates, job and date of birth are not read.
- Timestamp: `trans_date_trans_time` parsed as `%Y-%m-%d %H:%M:%S` and treated as UTC (the dataset carries no zone; this is an assumption recorded in the manifest's limitations).
- Account: `cc_num`. Target: the current row's `is_fraud`. Labels are never model inputs.
- Channel: `category` suffix `_pos` → pos, `_net` → web, anything else → unknown. All Sparkov rows are USD card purchases; the served model is therefore restricted to USD Purchase transactions on Web, POS or an unprovided channel, and refuses everything else as "model unavailable".
- Contract `layernet.account-sequence.v1`: the current transaction plus up to 32 **strictly earlier** transactions of the same card (same-second events excluded), left-padded, current token last. Ten features per token: log1p(amount)/10, UTC hour sin/cos (hour + minute/60), weekday sin/cos (Monday = 0), channel one-hot pos/web/unknown, log1p(hours before current)/10, is_current.
- Intake refuses missing files, overlapping file time ranges and duplicate `trans_num` values across files.

## Split (fixed)

- **Train:** `fraudTrain.csv` events before 2020-04-01 00:00:00.
- **Validation:** `fraudTrain.csv` events from 2020-04-01.
- **Test:** `fraudTest.csv` (later in time).
- Histories may reach back across split boundaries (an account's earlier transactions are legitimately known at scoring time); labels of earlier transactions are never inputs.

## Arms (fixed; no tuning)

| Arm | Model | Runs |
|---|---|---|
| `transformer` | `layernet-account-transformer.v1`: input linear → learned positions → 2 post-norm encoder layers (width 32, 4 heads, ReLU FFN 64, dropout 0.1) → head on the last token | seeds 42, 123, 2026 |
| `transformer_no_history` | same, history masked out | seeds 42, 123, 2026 |
| `xgboost_history` | XGBoost on the 9 current-token features + 10 history aggregates over the same causal window (count, mean/sd log amount, amount z-score, counts in 1 h / 24 h / 7 d, hours since previous, web/POS share); 600 trees max, lr 0.05, depth 6, subsample 0.8, colsample 0.8, early stopping 50 on validation AUC-PR | seeds 42, 123, 2026 |
| `logistic_current` | balanced logistic regression on the 9 current-token features only | 1 run |

Transformer training: AdamW lr 1e-3, weight decay 1e-4, batch 1,024, 4 epochs, `BCEWithLogitsLoss` with `pos_weight` = train negatives / positives (class imbalance), deterministic algorithms, 4 CPU threads. The epoch kept is the one with the highest **validation** Average Precision.

## Protocol (fixed)

1. Verify the configuration and hash this document; refuse a non-empty output directory.
2. Load and validate the data; record file hashes, row counts, split sizes, prevalence and channel counts.
3. Train every arm on train rows only. Score validation only.
4. On validation only: each run's threshold (max F1; ties → higher precision, then higher threshold); the served Transformer seed (highest validation AP); Platt calibration on the served seed's validation logits; review threshold (max validation F1 on calibrated scores); block threshold (lowest validation threshold with precision ≥ 0.90, never below review).
5. Write `selection-freeze.json` **before** the test file's labels are used.
6. Score test once per run. No retraining, re-selection or threshold change after this point. Any interruption after the freeze is reported as a deviation, never silently rerun.
7. Export the served seed's weights to a serving bundle (`layernet.serving-bundle.v1`) and verify it with an independent NumPy forward pass against PyTorch on test sequences; write parity fixtures for the TypeScript runtime.

## Analysis (fixed)

- **Primary metric:** test Average Precision. Also reported per run and split: PR-AUC, ROC-AUC, precision, recall and F1 at the frozen threshold, confusion counts, lift over prevalence.
- **Primary comparison:** `transformer − xgboost_history` test AP, per seed label; mean, sample SD and a descriptive two-sided 95 % Student-t interval (df = 2).
- **Ablation:** `transformer − transformer_no_history`, same treatment.
- **Robustness:** account-cluster bootstrap (whole cards resampled with replacement, 500 resamples, seed 20261209) of the seed-averaged AP differences.
- **Calibration (served model):** Brier score, log loss, equal-mass 10-bin ECE and reliability table on validation and test, for Platt-scaled and raw-sigmoid scores.
- **Threshold study (served model):** precision, recall and F1 at the review and block thresholds on validation and test.

## Interpretation rules (fixed)

- A difference is claimed only if both the seed interval and the bootstrap interval exclude zero; an interval including zero establishes no difference. Three seeds on one synthetic test file are not independent datasets: no significance claim.
- The Transformer is the serving engine because it consumes the account-history contract the product needs; that choice is **not** a claim that it beats the baselines. If `xgboost_history` scores higher, that is reported as the result.
- Calibrated scores are calibrated on synthetic validation data only; they are not fraud probabilities for real traffic.
- All results apply only to this synthetic simulation.

## Outputs

- Artifacts and manifest: `ml/artifacts/sparkov-account-transformer-v1/` (new; Git-ignored).
- Serving bundle: `models/account-transformer/sparkov-account-transformer-v1/model.json` and `parity-fixtures.json`; deployment is a separate step that writes `models/account-transformer/active.json`.
- Report: `ml/reports/sparkov-account-transformer-v1.md` (new), every number traced to the manifest.

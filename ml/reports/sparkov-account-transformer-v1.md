# Sparkov Account-History Transformer v1 — Results

**Experiment ID:** `sparkov-account-transformer-v1`  
**Status:** COMPLETE (started 2026-12-09T18:18:24.422486+00:00, completed 2026-12-10T12:10:39.857837+00:00)  
**Preregistration:** `ml/reports/sparkov-account-transformer-prereg-v1.md` (SHA-256 `87f62df4d50334501cf7888c45576c9cea4f4f180f795b593303174cba43d949`)  
**Configuration:** `ml/reports/sparkov-account-transformer-config-v1.json` (SHA-256 `ad8733fa4f147a368e9e257b9f62615f536b3aac7a77c7d2b709317d8051eeb3`)  
**Selection freeze:** `selection-freeze.json` (SHA-256 `12338f0d333f3a68ee591cca1ed954995c20358d237eca43275ccff583eef498`), written before test labels were used.  
**Source of every number:** `manifest.json` in the artifact directory (SHA-256 `f10c9ce7114ff220d9972e325fdcbd98654d3ba931adb37ad68bb618e4d85e51`), rendered by `layernet_ml.sparkov_report`.

All data are **synthetic** (Sparkov simulator). Nothing here is a claim about real bank traffic.

## Data

| Split | Rows | Fraud | Prevalence | Cards | First event | Last event |
|---|---:|---:|---:|---:|---|---|
| train | 1,097,693 | 6,343 | 0.578% | 968 | 2019-01-01 00:00:18 | 2020-03-31 23:59:55 |
| validation | 198,982 | 1,163 | 0.584% | 923 | 2020-04-01 00:03:39 | 2020-06-21 12:13:37 |
| test | 555,719 | 2,145 | 0.386% | 924 | 2020-06-21 12:14:25 | 2020-12-31 23:59:34 |

Files: `fraudTrain.csv` 1,296,675 rows, SHA-256 `fd7139200dbfcbed0b6742bbe05a4f1abce532c4fef20918228a651647a3e75d`; `fraudTest.csv` 555,719 rows, SHA-256 `12d553ab19440c752d2531ee1af44bb64f12cc3d3839f1649f19e81c230545f0`.
Channels (all rows): pos 456,883, web 294,854, unknown 1,100,657. Targets with same-second events excluded from their history: 44.
Validation and test prevalence differ, so AP/PR-AUC are not compared across splits.

## Test results by arm (thresholds frozen on validation)

Mean ± sample SD over seeds 42, 123, 2026 (logistic: one run).

| Arm | AP | PR-AUC | ROC-AUC | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|
| `transformer` | 0.8413 ± 0.0248 | 0.8413 ± 0.0248 | 0.9929 ± 0.0007 | 0.7766 ± 0.0426 | 0.7604 ± 0.0283 | 0.7678 ± 0.0251 |
| `transformer_no_history` | 0.4626 ± 0.0184 | 0.4625 ± 0.0184 | 0.9737 ± 0.0008 | 0.4168 ± 0.0300 | 0.5487 ± 0.0226 | 0.4736 ± 0.0267 |
| `xgboost_history` | 0.8264 ± 0.0018 | 0.8264 ± 0.0018 | 0.9954 ± 0.0000 | 0.8168 ± 0.0243 | 0.7127 ± 0.0194 | 0.7608 ± 0.0009 |
| `logistic_current` | 0.2713 | 0.2710 | 0.8967 | 0.3292 | 0.4653 | 0.3856 |

### Per run

| Arm | Seed | Val AP | Test AP | Test PR-AUC | Test ROC-AUC | Threshold | Test TP / FP / FN / TN |
|---|---:|---:|---:|---:|---:|---:|---|
| `transformer` | 42 | 0.9154 | 0.8687 | 0.8687 | 0.9936 | 4.78435 | 1,663 / 367 / 482 / 553,207 |
| `transformer` | 123 | 0.8862 | 0.8350 | 0.8349 | 0.9927 | 3.85614 | 1,669 / 605 / 476 / 552,969 |
| `transformer` | 2026 | 0.8793 | 0.8204 | 0.8203 | 0.9923 | 4.27772 | 1,561 / 449 / 584 / 553,125 |
| `transformer_no_history` | 42 | 0.5456 | 0.4656 | 0.4654 | 0.9743 | 3.80599 | 1,221 / 1,639 / 924 / 551,935 |
| `transformer_no_history` | 123 | 0.5510 | 0.4793 | 0.4792 | 0.9729 | 4.49626 | 1,185 / 1,506 / 960 / 552,068 |
| `transformer_no_history` | 2026 | 0.5172 | 0.4429 | 0.4428 | 0.9738 | 3.65802 | 1,125 / 1,812 / 1,020 / 551,762 |
| `xgboost_history` | 42 | 0.8767 | 0.8247 | 0.8247 | 0.9954 | 3.91978 | 1,481 / 272 / 664 / 553,302 |
| `xgboost_history` | 123 | 0.8767 | 0.8262 | 0.8262 | 0.9954 | 3.5303 | 1,548 / 377 / 597 / 553,197 |
| `xgboost_history` | 2026 | 0.8779 | 0.8284 | 0.8283 | 0.9953 | 3.42483 | 1,557 / 386 / 588 / 553,188 |
| `logistic_current` | — | 0.3343 | 0.2713 | 0.2710 | 0.8967 | 2.06722 | 998 / 2,034 / 1,147 / 551,540 |

Test prevalence is 0.386%: a random ranking has AP ≈ 0.0039.

## Comparisons (test AP)

| Comparison | Per-seed differences | Mean | Seed t-interval 95% | Bootstrap mean | Account bootstrap 95% | Verdict |
|---|---|---:|---|---:|---|---|
| transformer - xgboost_history | 0.0440, 0.0088, -0.0080 | 0.0149 | [-0.0510, 0.0808] | 0.0150 | [0.0004, 0.0341] | no difference established (an interval includes zero) |
| transformer - transformer_no_history | 0.4031, 0.3556, 0.3774 | 0.3787 | [0.3197, 0.4377] | 0.3785 | [0.3517, 0.4049] | higher |

Bootstrap: account-cluster bootstrap, seed-averaged average precision, 500 resamples (seed 20261209). The seed interval is descriptive (df = 2); three seeds on one synthetic test file are not independent datasets, so no significance claim is made.

## Served model

- Version `sparkov-account-transformer-v1+seed42` (seed 42, chosen by highest validation AP among Transformer seeds).
- Platt calibration on validation logits: a = 1.100727, b = -5.023989.
- Review threshold 0.560273 (max validation F1); block threshold 0.634924.
- Bundle `models/account-transformer/sparkov-account-transformer-v1/model.json`: file SHA-256 `89b5c71195ab3da8d22da20cec5da2a9fcc9b4f6e63c0bfb2d1450860233bfc1`, weights SHA-256 `25e736d800a9ec46792fdeafbaebd7872043399c951348a95dd1adcf3d2ab5c4`.

### Threshold study

| Split | Threshold | Precision | Recall | F1 | TP / FP / FN |
|---|---|---:|---:|---:|---|
| validation | review (0.5603) | 0.8764 | 0.8289 | 0.8520 | 964 / 136 / 199 |
| validation | block (0.6349) | 0.9004 | 0.8005 | 0.8475 | 931 / 103 / 232 |
| test | review (0.5603) | 0.8192 | 0.7753 | 0.7966 | 1,663 / 367 / 482 |
| test | block (0.6349) | 0.8568 | 0.7501 | 0.7999 | 1,609 / 269 / 536 |

### Calibration

| Scores | Brier | Log loss | ECE (equal-mass, 10 bins) | Top 0.1%: mean predicted / observed |
|---|---:|---:|---:|---|
| Platt, validation | 0.001388 | 0.005529 | 0.000127 | 0.9283 / 0.9949 |
| Platt, test | 0.001219 | 0.005034 | 0.000407 | 0.9259 / 0.9964 |
| Raw sigmoid, test | 0.010114 | 0.043943 | 0.026403 | 0.9990 / 0.9964 |

Reliability (Platt, test; equal-mass bins):

| Bin | Rows | Mean predicted | Observed rate |
|---:|---:|---:|---:|
| 1 | 55,572 | 0.00001 | 0.00004 |
| 2 | 55,572 | 0.00001 | 0.00002 |
| 3 | 55,572 | 0.00001 | 0.00002 |
| 4 | 55,572 | 0.00002 | 0.00002 |
| 5 | 55,572 | 0.00002 | 0.00002 |
| 6 | 55,572 | 0.00003 | 0.00004 |
| 7 | 55,572 | 0.00004 | 0.00009 |
| 8 | 55,572 | 0.00006 | 0.00011 |
| 9 | 55,572 | 0.00012 | 0.00027 |
| 10 | 55,571 | 0.04175 | 0.03799 |

Calibration was fitted on synthetic validation data. The app shows this Platt score but records its semantics as `uncalibrated-model-score`, because the calibration has not been checked on product traffic.

## Training

| Arm | Seed | Selected epoch | Selected val AP | Epoch val APs | Seconds (all epochs) |
|---|---:|---:|---:|---|---:|
| `transformer` | 42 | 4 | 0.9154 | 0.8121, 0.8724, 0.9007, 0.9154 | 2623 |
| `transformer` | 123 | 4 | 0.8862 | 0.8108, 0.8300, 0.8599, 0.8862 | 1471 |
| `transformer` | 2026 | 4 | 0.8793 | 0.8106, 0.8311, 0.8667, 0.8793 | 46664 |
| `transformer_no_history` | 42 | 4 | 0.5456 | 0.5017, 0.5129, 0.5014, 0.5456 | 2168 |
| `transformer_no_history` | 123 | 3 | 0.5510 | 0.5010, 0.5280, 0.5510, 0.4894 | 1640 |
| `transformer_no_history` | 2026 | 2 | 0.5172 | 0.4384, 0.5172, 0.4966, 0.4047 | 2475 |
| `xgboost_history` | 42 | 488 trees | — | — | — |
| `xgboost_history` | 123 | 599 trees | — | — | — |
| `xgboost_history` | 2026 | 597 trees | — | — | — |

Seconds are wall-clock and include any time the host was suspended (see Deviations).
Transformer parameters: 18,529. Environment: {"python": "3.12.14", "torch": "2.6.0+cpu", "numpy": "2.5.3", "platform": "Windows-11-10.0.26300-SP0", "threads": 4}.

## Interpretation (preregistered rules)

- **Primary (Transformer vs XGBoost on history aggregates):** no difference established (an interval includes zero).
- **Ablation (history vs no history):** higher.
- The Transformer serves because it consumes the account-history contract the product needs. That is not a claim that it beats the baselines.
- Results apply only to this synthetic simulation; the model is limited to USD purchases on Web/POS/unprovided channels with an account reference.

## Deviations

From `ml/research/DEVIATION_LOG.md` (append-only; the log is authoritative):

| ID | Date found | Experiment | Type | What happened | Effect on results | Status |
|---|---|---|---|---|---|---|
| D-009 | 2026-12-09 | sparkov-account-transformer-v1 | Failed run (out of memory) | First launch at 18:07:55Z loaded and validated the data, then stopped during epoch 1 of the first Transformer arm (seed 42) with `numpy._ArrayMemoryError` (2.58 MiB batch allocation) while a dry-run unit test ran concurrently on a 7.4 GB machine. No artifact was written (output directory empty), no selection was made, test labels were not used. Rerun from the start into the same, still-empty directory with no concurrent work. | None: the failure precedes training completion, selection and test access; the rerun uses the identical preregistration, configuration and code. | Recorded |
| D-010 | 2026-12-09 | sparkov-account-transformer-v1 | Provenance deviation | Run launched from an uncommitted working tree on branch `feat/transformer-primary` (owner approval for commits pending). The manifest records the SHA-256 of the preregistration, configuration and every experiment source file, which identifies the exact code; the commit that stores them is to be recorded here once made. | None on numbers; provenance relies on the recorded file hashes until committed. | Resolved 2026-12-11: the runner, configuration, preregistration and report were committed unchanged in `4a73959` on `feat/transformer-primary`; the manifest's `source_sha256` was taken over the Windows working copies (CRLF). `account_sequence.py`, `account_transformer.py` and `sparkov_data.py` match the committed bytes directly; `sparkov_experiment.py` and `evaluation.py` are stored by Git with LF and match the recorded hashes after LF→CRLF conversion, with no other byte difference (same class of storage effect as D-006). |
| D-011 | 2026-12-10 | sparkov-account-transformer-v1 | Interruption (host sleep) | The laptop entered sleep/hibernate at 20:47Z on 2026-12-09, during epoch 2 of the third Transformer seed (2026), and woke at 08:53Z on 2026-12-10 (Windows System log events 42/107/1). The process was suspended, not killed, and resumed in place; the run completed with exit 0. The recorded wall-clock seconds for that seed (46,664) therefore include about 12 hours of suspension. | None on metrics, selection or test access; only the per-epoch timing of seed 2026 is inflated. | Recorded |

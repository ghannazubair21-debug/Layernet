# Sparkov FYP evaluation v1 — E2, E4, E5, E6, E7

**Experiment:** `sparkov-fyp-evaluation-v1`. **Preregistration:** `ml/reports/sparkov-fyp-evaluation-prereg-v1.md` (SHA-256 `67131fb9ceed7c040442eedd9083f341faa4b6023a54ec8eb9cfaefb73157c35`). **Configuration:** SHA-256 `90b7b35b3a994f5ed3d8779928e75ceb5f146708f595020281aeff5286104043`. **Run:** 2026-12-13T17:27:58.348940+00:00 → 2026-12-13T18:28:00.518703+00:00, git `ae8f0f6` (working tree; see deviations). **Manifests:** `ml/artifacts/sparkov-fyp-evaluation-v1-run3/manifest.json` (SHA-256 `7e91affd3aae4341abf34987df8f46ca6f61928cfc8f0bb0584d02c9bf8ceac4`), `ml/artifacts/sparkov-runtime-latency-v1-run2/manifest.json` (SHA-256 `61b7f9d6e4f4889235f4d1a7d2e273ed859586e49d4d3ec4788544cdd9da95ce`). Every number below is copied from those manifests by `ml/src/layernet_ml/sparkov_fyp_report.py`.

**Scope.** Post-hoc evaluation of the frozen served model of `sparkov-account-transformer-v1` (seed 42). Nothing was trained, tuned or re-selected. Sparkov is simulated card data: no result here is a claim about real bank traffic, other currencies or transaction types, or Pakistan.

**Runs and deviations.** The first launch failed with `MemoryError` in the E4 bootstrap before writing any result (D-013); the second was stopped before E2 to lower the E2 batch size (D-014). Both folders are preserved. The numbers below come from the third run; every step is deterministic and nothing was selected on test. Its validation-only rules threshold equals the first run's: see `selection-freeze.json` (threshold 36).

## E5 — operating point at the frozen thresholds

Test period: 555,719 transactions, prevalence 0.00386 (2,145 fraud). Recomputed confusion counts equal the source manifest: **True**. Validation AP recomputed from the saved weights: 0.9154.

| Operating point | TP | FP | FN | TN | Precision | Recall | FPR | Alerts / 1,000 | False alerts / 1,000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Validation, Review ≥ 0.560273 | 964 | 136 | 199 | 197,683 | 0.8764 | 0.8289 | 0.000687 | 5.528 | 0.683 |
| Validation, Block ≥ 0.634924 | 931 | 103 | 232 | 197,716 | 0.9004 | 0.8005 | 0.000521 | 5.196 | 0.518 |
| Test, Review ≥ 0.560273 | 1,663 | 367 | 482 | 553,207 | 0.8192 | 0.7753 | 0.000663 | 3.653 | 0.660 |
| Test, Block ≥ 0.634924 | 1,609 | 269 | 536 | 553,305 | 0.8568 | 0.7501 | 0.000486 | 3.379 | 0.484 |

FPR = FP / (FP + TN). Alerts per 1,000 = (TP + FP) / N × 1,000. Thresholds were chosen on validation in the source study; none was chosen here.

## E7 — test Average Precision by calendar month

| Month | Rows | Fraud | Prevalence | First event | Last event | AP | 95% account bootstrap | Lift | Recall at Review | Supported (≥ 30 fraud) |
|---|---:|---:|---:|---|---|---:|---|---:|---:|---|
| 2020-06 | 30,058 | 133 | 0.00442 | 2020-06-21T12:14:25Z | 2020-06-30T23:59:50Z | 0.9208 | [0.8577, 0.9572] | 208.1 | 0.8722 | yes |
| 2020-07 | 85,848 | 321 | 0.00374 | 2020-07-01T00:00:08Z | 2020-07-31T23:59:25Z | 0.8019 | [0.7098, 0.8561] | 214.5 | 0.7103 | yes |
| 2020-08 | 88,759 | 415 | 0.00468 | 2020-08-01T00:00:09Z | 2020-08-31T23:59:31Z | 0.8930 | [0.8509, 0.9271] | 191.0 | 0.7807 | yes |
| 2020-09 | 69,533 | 340 | 0.00489 | 2020-09-01T00:01:26Z | 2020-09-30T23:59:23Z | 0.8946 | [0.8408, 0.9271] | 183.0 | 0.7824 | yes |
| 2020-10 | 69,348 | 384 | 0.00554 | 2020-10-01T00:00:02Z | 2020-10-31T23:59:40Z | 0.8849 | [0.8309, 0.9264] | 159.8 | 0.7969 | yes |
| 2020-11 | 72,635 | 294 | 0.00405 | 2020-11-01T00:00:15Z | 2020-11-30T23:59:45Z | 0.8788 | [0.8227, 0.9206] | 217.1 | 0.8027 | yes |
| 2020-12 | 139,538 | 258 | 0.00185 | 2020-12-01T00:00:55Z | 2020-12-31T23:59:34Z | 0.8239 | [0.7431, 0.8737] | 445.6 | 0.7248 | yes |

Test rows outside the listed months: 0. June 2020 covers only the last days of the month (the test file starts 2020-06-21). Monthly intervals overlap heavily wherever they do; no trend test was preregistered and none is claimed.

## E4 — retired rules baseline vs the served Transformer

Rules code recovered byte-exact from `91d5bf5` (SHA-256: `lib/fraudAnalysis.ts` `0bc5cdcc577b…`, `lib/riskBands.ts` `415f93125308…`, `lib/currency.ts` `a662881f578d…`), executed as TypeScript; never restored to the application.

| Model | Test AP |
|---|---:|
| Rules baseline v1.1 (integer score 0–100) | 0.0445 |
| Served Transformer (seed 42) | 0.8687 |

Difference (Transformer − rules), account-cluster bootstrap (500 resamples): mean 0.8243, 95% interval [0.8052, 0.8394]; interval includes zero: **False**.

Validation-only threshold (max F1), frozen at 2026-12-13T17:29:23.749391+00:00: **36**; rules validation AP 0.0542.

| Operating point | TP | FP | FN | TN | Precision | Recall | FPR | Alerts / 1,000 | False alerts / 1,000 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rules, historical Review ≥ 60 | 0 | 0 | 2,145 | 553,574 | — | 0.0000 | 0.000000 | 0.000 | 0.000 |
| Rules, historical Block ≥ 85 | 0 | 0 | 2,145 | 553,574 | — | 0.0000 | 0.000000 | 0.000 | 0.000 |
| Rules, validation max-F1 threshold | 815 | 15,605 | 1,330 | 537,969 | 0.0496 | 0.3800 | 0.028190 | 29.547 | 28.081 |
| Transformer, Review (E5) | 1,663 | 367 | 482 | 553,207 | 0.8192 | 0.7753 | 0.000663 | 3.653 | 0.660 |

The rules score takes 56 distinct values on test (min 0, max 56).

## E2 — explanation faithfulness (deletion and insertion)

Full-coalition logits reproduce the stored test scores (max |Δ| 2.38e-07); Shapley efficiency gap max 3.55e-15.

Mean |Shapley| (log-odds) and share of rows where the player ranks first: amount 0.862 / 0.411; time_of_day 0.818 / 0.231; day_of_week 0.273 / 0.187; channel 0.227 / 0.152; history 1.644 / 0.019.

### Log-odds (primary)

| Subset | Rows | Deletion area: Shapley / expected random / seeded random | Deletion gain (95% CI) | Rows with gain > 0 | Insertion area: Shapley / expected / seeded | Insertion gain (95% CI) | Rows with gain > 0 |
|---|---:|---|---|---:|---|---|---:|
| all | 555,719 | -5.3586 / -4.3975 / -4.3965 | 0.9611 [0.9552, 0.9675] | 0.999 | -2.7096 / -4.3975 / -4.3981 | 1.6879 [1.6742, 1.7024] | 0.996 |
| fraud | 2,145 | -1.8943 / 1.3215 / 1.3355 | 3.2158 [3.1513, 3.2722] | 1.000 | 3.9242 / 1.3215 / 1.3331 | 2.6027 [2.5577, 2.6463] | 1.000 |
| flagged_review_or_block | 2,030 | -1.7472 / 1.6713 / 1.6943 | 3.4185 [3.3747, 3.4671] | 1.000 | 4.3759 / 1.6713 / 1.6785 | 2.7046 [2.6473, 2.7667] | 1.000 |

### Calibrated probability (secondary)

| Subset | Rows | Deletion area: Shapley / expected random / seeded random | Deletion gain (95% CI) | Rows with gain > 0 | Insertion area: Shapley / expected / seeded | Insertion gain (95% CI) | Rows with gain > 0 |
|---|---:|---|---|---:|---|---|---:|
| all | 555,719 | 0.000681 / 0.007106 / 0.007140 | 0.006426 [0.006196, 0.006674] | 0.999 | 0.034536 / 0.007106 / 0.007117 | 0.027429 [0.026537, 0.028418] | 0.989 |
| fraud | 2,145 | 0.131989 / 0.346827 / 0.350648 | 0.214838 [0.207365, 0.221420] | 0.999 | 0.555565 / 0.346827 / 0.349135 | 0.208738 [0.203855, 0.213701] | 0.982 |
| flagged_review_or_block | 2,030 | 0.147633 / 0.384847 / 0.389024 | 0.237214 [0.232403, 0.242338] | 1.000 | 0.614315 / 0.384847 / 0.387310 | 0.229468 [0.223616, 0.236134] | 0.984 |

Gain is measured against the exact expectation over all 120 player orders; positive means the Shapley ranking moves the score faster than chance. With exact Shapley values over the same value function this is expected unless players interact strongly, so the result describes the explanation's internal consistency with the model, **not** its usefulness to analysts (no user study was done).

## E6 — TypeScript runtime latency (inference only)

Node v24.12.0 (V8 13.6.233.17-node.37), win32 10.0.26300 x64, AMD Ryzen 5 7430U with Radeon Graphics, 12 logical CPUs, 7.4 GiB; vitest (pool forks, one file), single-threaded JavaScript, no WebAssembly or native code. Model sparkov-account-transformer-v1+seed42. Bundle load + verification (n = 5): p50 12.6 ms, p95 23.5 ms.

| History length | Forward pass p50 / p95 (ms) | Score + explain p50 / p95 (ms) | Forward passes in score + explain |
|---:|---|---|---:|
| 1 | 2.60 / 3.44 | 81.9 / 102.3 | 33 |
| 2 | 1.74 / 3.37 | 79.6 / 109.3 | 34 |
| 4 | 1.75 / 3.44 | 101.1 / 119.9 | 36 |
| 8 | 2.73 / 2.82 | 99.2 / 121.3 | 40 |
| 12 | 2.78 / 3.86 | 88.5 / 125.4 | 44 |
| 16 | 2.34 / 3.93 | 102.2 / 133.2 | 48 |
| 20 | 3.52 / 4.65 | 174.3 / 212.3 | 52 |
| 24 | 3.10 / 4.24 | 173.1 / 199.7 | 56 |
| 28 | 2.49 / 4.68 | 201.0 / 224.0 | 60 |
| 32 | 2.52 / 4.45 | 184.6 / 260.9 | 64 |

All 32 lengths are in the manifest. Protocol: globalWarmupForwardPasses = 200, warmupPerLength = {'forward': 20, 'scoreAndExplain': 5}, repetitionsPerLength = {'forward': 200, 'scoreAndExplain': 50}, modelLoadRepetitions = 5, clock = performance.now() around each call, order = history lengths ascending; forward pass then score-and-explain at each length. Excludes database reads, HTTP, authentication and serverless cold start. One laptop, one process: **not** a throughput or bank-scale claim. The first E6 run was interrupted by system sleep and is preserved but not used (deviation D-012).


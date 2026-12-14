# Preregistration — Sparkov FYP evaluation v1 (E2, E4, E5, E6, E7)

**Experiment ID:** `sparkov-fyp-evaluation-v1`
**Frozen:** 2026-12-13, before any E2, E4, E6 or E7 result was computed.
Configuration file: `ml/reports/sparkov-fyp-evaluation-config-v1.json`
Configuration SHA-256 (exact file bytes): `90b7b35b3a994f5ed3d8779928e75ceb5f146708f595020281aeff5286104043`
Runner: `ml/src/layernet_ml/sparkov_fyp_evaluation.py` (`python -m layernet_ml.cli evaluate-sparkov-fyp`). It refuses to start unless the configuration file equals `frozen_configuration()`, refuses a non-empty output folder, and records the SHA-256 of this document, the configuration and its source files in its manifest.
E6 harness: `scripts/ml/runtime-latency.eval.ts` with `vitest.ml-eval.config.mts`.

## 1. What this is and is not

A post-hoc evaluation of the **frozen** served model of `sparkov-account-transformer-v1` (seed 42, Platt calibration, Review ≥ 0.560273, Block ≥ 0.634924; `ml/reports/sparkov-account-transformer-v1.md`). Nothing is trained, retrained, tuned or re-selected. No model, feature, split, threshold or scoring behaviour of the application changes. Data: the same hashed Sparkov files (`fraudTrain.csv` `fd713920…`, `fraudTest.csv` `12d553ab…`), the same chronological split and the same test file (555,719 rows, 2,145 fraud). **Sparkov is simulated; nothing here is a claim about real bank traffic, other currencies, other transaction types or Pakistan.**

**Prior exposure, stated honestly.** The source study already reported, from the same test scores, test AP, precision and recall at both thresholds and the confusion counts. E5 re-derives operating-point quantities from those counts, so it is descriptive and adds no new test exposure. E7 splits the same scores by month. E2, E4 and E6 measure quantities that were not computed before. No choice below depends on a test result.

## 2. Parts

### E5 — operating point at the frozen thresholds
From the served model's stored test logits (`test-scores.npz`, key `transformer_0` = seed 42) and the frozen calibration, at each frozen threshold: TP, FP, FN, TN, prevalence, precision, recall, false-positive rate FP/(FP+TN), alerts per 1,000 transactions (TP+FP)/N·1000 and false alerts per 1,000. The run **fails** unless the recomputed test counts equal the source manifest's `test_at_review` and `test_at_block`. The same quantities on the validation period are reported alongside (validation logits are recomputed from the saved seed-42 weights).

### E7 — monthly stability
Test rows grouped by calendar month of the event time (as loaded by the source intake): 2020-06 to 2020-12. Per month: rows, fraud, prevalence, first and last event, test AP of the served logits, lift over prevalence, the Review operating point, and an account-cluster bootstrap 95% percentile interval for AP (500 resamples, seed 20261213). A month with fewer than **30** fraud rows is marked **unsupported** (AP still printed, not interpreted). June 2020 holds only the last ten days (the test file starts 2020-06-21); this is stated, not corrected. No retraining, recalibration or per-month threshold.

### E4 — retired rules baseline vs the served model
- **Implementation:** the exact LayerNet rules baseline v1.1 that the application used until it was retired by `4a73959` (PR #31). Files are taken from its parent commit `91d5bf5`: `lib/fraudAnalysis.ts` (blob `f10d6083…`), `lib/riskBands.ts` (`930e7415…`), `lib/currency.ts` (`44221161…`). The runner writes them byte-exact into the run's artifact folder after checking the blob ids, and the TypeScript itself scores the rows. It is **not** restored to the application and is never used for live scoring.
- **Inputs:** the rules read amount, currency, type, channel and UTC hour; Sparkov supplies each exactly: currency `USD`, type `Purchase` (all Sparkov rows are card purchases), channel `pos` → `POS`, `web` → `Web`, `unknown` → not provided (the inverse of the serving eligibility mapping), timestamp = the Sparkov clock time as UTC (the source study's assumption). Location is not scored by the rules. No approximation is needed, so E4 is not blocked.
- **Thresholds:** (a) the historical shipped thresholds Review ≥ 60, Block ≥ 85, unchanged; (b) one threshold chosen on **validation only** by the source study's rule (max F1 over distinct scores; ties → higher precision, then higher threshold), written to `selection-freeze.json` before any E4 test metric is computed.
- **Metrics:** test AP of the rules score (integer 0–100, ties allowed) and of the served logits; the operating points above; the served Transformer's Review point for reference; the AP difference (served − rules) with the source study's account-cluster bootstrap (500 resamples, seed 20261213). An interval that includes zero is reported as "no difference established".

### E2 — explanation faithfulness (deletion and insertion)
- **Players:** the five players of the served explanation `exact-shapley-feature-groups+history-occlusion.v1`: amount, time of day, day of week, channel (current-token feature groups) and account history.
- **Masking (identical to serving, `lib/ml/explain.ts`):** an absent current-token group takes the bundle's `referenceToken` values; absent history means every earlier token is zeroed and masked out. All 32 coalitions are evaluated with the saved seed-42 PyTorch weights (the reference forward pass whose parity with the TypeScript runtime was verified when the bundle was exported). The run **fails** if any full-coalition logit differs from the stored test logit by more than 1e-4.
- **Explanation under test:** exact Shapley values from those coalitions (the values the application shows).
- **Order:** players by signed Shapley value, descending (ties keep the player order above).
- **Curves:** deletion removes players from the full coalition in that order; insertion adds them to the empty coalition. Each curve has 6 points (k = 0..5); its area is the trapezoidal mean. Primary space: log-odds (the space the explanation is stated in); secondary: calibrated probability.
- **Baselines:** (i) the **exact expectation over all 120 player orders** (deterministic); (ii) one uniformly random order per row drawn with seed 20261213.
- **Statistics:** per row, deletion gain = expected-random area − Shapley area, insertion gain = Shapley area − expected-random area (positive = the explanation ranks the players that move the score better than chance). Mean gain with an account-cluster bootstrap 95% percentile interval (1,000 resamples, seed 20261213), and the share of rows with a positive gain, for: all test rows, fraud-labelled rows, and rows the served model flags (probability ≥ Review threshold).
- **Interpretation limits (fixed now):** with exact Shapley values over the same value function, a positive gain is expected whenever the players interact weakly, so this tests how much interaction erodes the ranking; it is a property of the explanation and model, **not** evidence that the explanation helps analysts. No user study is done or claimed. Occlusion of individual history transactions is not evaluated here.

### E6 — TypeScript runtime latency
- **What:** the application's own inference code (`lib/ml/transformer.ts`, `lib/ml/explain.ts`) with the deployed bundle, loaded and verified by `verifyBundle` from `active.json`.
- **Measured:** (a) one forward pass (`transformerLogit`); (b) the full score-and-explain call (`scoreAndExplain`: 32 coalition passes plus one occlusion pass per earlier transaction), for history lengths 1–32; (c) bundle load and verification, 5 repetitions, reported separately.
- **Protocol:** 200 global warm-up forward passes; per length, 20 forward and 5 score-and-explain warm-up calls, then 200 and 50 timed calls; `performance.now()` around each call; lengths ascending. p50, p95, mean, min, max. Inputs are deterministic synthetic events (latency does not depend on the values).
- **Environment recorded:** Node and V8 versions, OS, CPU model, logical CPUs, memory; single-threaded JavaScript. Run on the developer laptop while no other experiment runs.
- **Excluded:** database reads, HTTP, authentication, serialization, cold start of a serverless function. **No claim about bank-scale throughput or production latency.**

## 3. Outputs and reporting

Manifests: `ml/artifacts/sparkov-fyp-evaluation-v1/manifest.json` (E2, E4, E5, E7) and `ml/artifacts/sparkov-runtime-latency-v1/manifest.json` (E6). Report: `ml/reports/sparkov-fyp-evaluation-v1.md`, every number copied from a manifest. Deviations are logged in `ml/research/DEVIATION_LOG.md`; a failed or interrupted run is reported, not silently rerun. Registry entries go in `ml/research/EXPERIMENT_REGISTRY.md`.

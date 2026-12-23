# Preregistration: PaySim SGD seeds v2 (Q1 and a repeat of the Phase 16 ablation)

**Experiment ID:** `paysim-sgd-seeds-v2`. **Written:** 2026-12-23, before any training for this experiment. The commit that adds this file also adds the code; the runner refuses to start if either has uncommitted changes.

## Why

- Phase 16 (R-16) stays PARTIAL: one test scoring attempt was aborted (D-002), and with three seeds the interval of its main difference includes zero.
- Q1 asks whether the Transformer beats the history-enabled SGD model. With three SGD seeds the interval also includes zero, mostly because the SGD result varies a lot between seeds.

This is a new experiment. It does not change the status or the numbers of Phase 16.

## What was already known

The PaySim test period has been used before. The results of seeds 42, 123 and 2026 were known when this plan was written, and in all three the history arm and the Transformer had the higher Average Precision (AP). A result in the same direction is therefore expected. This experiment measures how stable the differences are; **it is not a test on unseen data and does not complete R-17.**

## Design

- Data, split, sequence contract, features, SGD settings, class weight, batch size and in-batch shuffling: exactly those of Phase 16 (`paysim-history-ablation-config-v1.json`).
- Arms: `current_only` and `history_enabled`, trained with the same seed and the same batch order.
- **Seeds: 1001 to 1030.** None has been used on PaySim. No seed may be dropped or added.
- Seeds 42, 123 and 2026 are also trained, only to check the procedure: their coefficients must equal the saved Phase 16 models exactly. If not, the run stops before validation. They are not part of any new result.
- All models are trained in one pass over the training split; each keeps its own shuffling and is independent of the others.
- Transformer: the three saved models of `paysim-transformer-seeds-v1`, through their saved, hash-checked test scores. No Transformer is trained.

## Order

1. Train and save all models. 2. Score validation and freeze each threshold (maximum F1, same tie rule). 3. Score the test period once. 4. Compute the analysis below. A failure after step 2 is recorded as a deviation.

## Analysis

Main measure: test AP. Two main comparisons, each with 97.5% intervals so that together they use a 5% error budget:

| Comparison | Interval over seeds | Interval over test days |
|---|---|---|
| A. History minus current-only SGD, paired by seed | Student t, 30 differences | Bootstrap of whole test days |
| B. Transformer minus history-enabled SGD | Welch, 3 against 30 seeds | The same bootstrap |

The bootstrap draws the 24-step days of the test period with replacement 10,000 times (seed 20261223) and recomputes the difference of the mean AP over seeds. The same days are used for all models in a draw.

**Decision rule:** a difference is called established *on this simulated split* only if **both** intervals exclude zero on the same side. Otherwise it is "not established". No other test, seed count or measure will be used to change the verdict.

Also reported: mean, SD, minimum and maximum AP per arm; number of seeds with a positive difference; number of SGD seeds below every Transformer; ROC-AUC, precision and recall at the frozen thresholds in the manifest.

## Limits

One simulator, one split, about 17 test days, fraud labels produced by the simulator. The SGD model is a simple linear model, so comparison B says nothing about stronger models such as gradient boosting. Nothing here applies to real bank traffic.

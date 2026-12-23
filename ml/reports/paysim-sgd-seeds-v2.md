# Result: PaySim SGD seeds v2 (Q1 and a repeat of the Phase 16 ablation)

**Experiment ID:** `paysim-sgd-seeds-v2`. **Run:** 2026-12-23, commit `254c752`, complete at the first attempt. **Plan:** `paysim-sgd-seeds-prereg-v2.md`, committed before the run. **Status:** COMPLETE.

## Result

Test Average Precision (AP) on 817,649 rows with 4,250 frauds:

| Model | Seeds | Mean AP | SD | Range |
|---|---|---|---|---|
| SGD, current transaction only | 30 | 0.0364 | 0.0068 | 0.0163 to 0.0386 |
| SGD with recipient history | 30 | 0.0999 | 0.0372 | 0.0165 to 0.1446 |
| Transformer (saved) | 3 | 0.1458 | 0.00005 | 0.1458 to 0.1459 |

| Comparison | Difference | 97.5% interval over seeds | 97.5% interval over test days | Verdict by the plan |
|---|---|---|---|---|
| A. History minus current-only SGD | +0.064 | 0.046 to 0.081 | 0.034 to 0.143 | **Established: higher** |
| B. Transformer minus history-enabled SGD | +0.046 | 0.030 to 0.062 | 0.029 to 0.073 | **Established: higher** |

- History gave the higher AP in 28 of 30 seeds. It was lower in seeds 1006 and 1018.
- All 30 history-enabled SGD models scored below all three Transformers. The best one reached 0.1446, close to the Transformer's 0.1458.

## What it means

- **Q1 is answered for this split:** the Transformer has a higher AP than the history-enabled SGD model.
- **The Phase 16 finding is confirmed with more seeds on the same split.** Phase 16 itself stays PARTIAL and its numbers do not change.
- Much of difference B comes from the unstable SGD training. The Transformer gives nearly the same result with every seed; SGD does not.

## What it does not mean

- The test period had been used before and the direction was known from three seeds. This is **not** evidence on unseen data and does not complete R-17.
- The data are simulated, with one split and 17 test days. The comparison is with a simple linear model, not with gradient boosting.
- The Transformer has only three seeds. Their spread is very small, but three seeds cannot show a rare bad run.
- An AP of 0.146 is still low. No claim about real bank traffic follows.

## Checks

- Seeds 42, 123 and 2026, trained in the same pass, reproduced all six saved Phase 16 models exactly.
- All 60 AP values, both seed intervals and both verdicts were recomputed from the saved scores with separately written code. AP agreed to 1e-15. A bootstrap with another seed gave 0.034 to 0.142 and 0.029 to 0.073. Weighted AP agreed with scikit-learn to 1e-9.
- Files: `ml/artifacts/paysim-sgd-seeds-v2/` (local). SHA-256 of `test-scores.npy`: `414550d141d5f556a7eebe02174cf0760d6ff09c19e351b845d19b184048c80c`.

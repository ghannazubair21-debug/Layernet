# Diagnostics for open research questions Q2, Q3 and Q4

**Date:** 2026-12-22. **Tool:** `ml/research/tools/open_question_diagnostics.py`. **Data written:** `open-question-diagnostics-v1.json`, next to this file.

**What this is:** checks on saved models and saved scores. Nothing was trained, no model or threshold was chosen, and no artifact was changed. The test sets had been opened long before, so these results explain earlier results. They are not new evidence of performance. PaySim is simulated data.

## Q2: why do two PaySim seeds have identical test metrics?

The question concerns the current-only SGD models of the Phase 16 ablation, seeds 42 and 2026 (AP 0.038608, ROC-AUC 0.835572 in both).

| Check on 817,649 test rows | 42 vs 2026 | 42 vs 123 |
|---|---|---|
| Same coefficients | No | No |
| Same scores | No | No |
| No two rows ordered in opposite ways (ties allowed) | **Yes** | No |
| Same rows flagged at the frozen thresholds | **Yes** | No |

**Answer:** they are two different models that rank the test rows in the same order, so metrics that depend only on order agree. It is not a copied file. Seed 123 gives the mean amount a negative weight (−0.487), while seeds 42 and 2026 give it a positive one (5.219 and 3.997), so it ranks differently. The three seeds therefore carry less independent information than their number suggests.

## Q3: why do all three Transformer seeds flag the same 2,376 frauds?

All three seeds flag exactly the same 2,376 of 4,250 test frauds. History means earlier-step transactions of the same recipient.

| Fraud type | Recipient has history | Frauds | Flagged |
|---|---|---:|---:|
| TRANSFER | No | 2,125 | 2,125 |
| CASH_OUT | No | 561 | 251 |
| CASH_OUT | Yes | 1,564 | 0 |

Among cash-outs without history, an amount of at least 714,218.48 reproduces the flag for all 561 rows.

**Answer:** on frauds, at the frozen thresholds, the model acts like a short rule: no recipient history, and either a transfer or a large cash-out. This is a pattern of the simulator that every seed finds.

**Limits:** only frauds were examined, so this does not describe which legitimate rows are flagged. The amount limit was read from the test frauds and must not be used as a rule. The gap between the lowest flagged and the highest missed fraud score is only 0.00004 to 0.00017, so the exact limit depends on the frozen threshold.

## Q4: how uncertain are the ULB results?

The saved models were applied again to the 56,746 test rows, of which 74 are fraud. The recomputed ensemble AP equals the recorded one (0.6109966561). Intervals come from 2,000 bootstrap samples that keep the number of fraud and legitimate rows fixed (seed 20261222).

| Model | Average Precision | 95% interval |
|---|---:|---|
| Random Forest | 0.8073 | 0.7200 to 0.8912 |
| XGBoost | 0.7726 | 0.6801 to 0.8621 |
| Weighted ensemble | 0.6110 | 0.5099 to 0.7177 |
| Isolation Forest | 0.0357 | 0.0274 to 0.0481 |

| Paired difference | Observed | 95% interval |
|---|---:|---|
| Random Forest minus XGBoost | 0.0347 | 0.0132 to 0.0621 |
| XGBoost minus ensemble | 0.1616 | 0.0842 to 0.2371 |
| Random Forest minus ensemble | 0.1963 | 0.1194 to 0.2698 |

**Answer:** each single result is uncertain by roughly 0.09 to 0.11 in either direction. On these rows, both supervised models rank better than the ensemble.

**Limits:** the comparisons were not planned in advance and were not corrected for being several. The intervals cover only the sampling of test rows. They do not cover training again with another seed, another time period, or related transactions in the two days of data. They do not show that Random Forest is better in general.

## Reproduce

```
python ml/research/tools/open_question_diagnostics.py q2 q3 q4 --root ml --out ml/reports/open-question-diagnostics-v1.json
```

Needs the local ML artifacts and source files, which are not in Git. The tool checks the PaySim and ULB source hashes and the ULB model hashes before it uses them. Q2 and Q3 have no such hash check for the saved PaySim models and scores; `ml/research/tools/verify_evidence.py` covers those that are pinned in a manifest.

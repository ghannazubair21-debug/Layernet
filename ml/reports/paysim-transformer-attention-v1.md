# Result: what the PaySim Transformer attends to (Q7)

**Experiment ID:** `paysim-transformer-attention-v1`. **Run:** 2026-12-23. **Plan:** `paysim-transformer-attention-prereg-v1.md`, committed before the run. **Status:** COMPLETE. Descriptive; nothing was trained.

## 1. Does the model use history? Yes

| All 817,649 test rows | With history | History hidden |
|---|---|---|
| Average Precision, each of the three seeds | 0.1458 to 0.1459 | 0.0386 |
| Frauds flagged (of 4,250) | 2,376 | 2,997 |
| Other rows flagged (of 813,399) | 12,334 to 12,360 | about 106,760 |

History mainly **removes false alarms**: about 94,400 fewer, at the cost of missing 621 more frauds. This fits the earlier finding (Q3) that the flagged frauds have no earlier recipient history. 63% of the frauds have none, against 14% of other rows. An active recipient makes the model less suspicious.

## 2. Which part of history matters most? The most recent bucket

| Mean absolute change of the logit when one bucket is hidden | Seed 42 | Seed 123 | Seed 2026 |
|---|---|---|---|
| Newest bucket | 0.174 | 0.189 | 0.192 |
| Second newest | 0.155 | 0.061 | 0.068 |
| Third newest | 0.033 | 0.039 | 0.021 |
| Oldest | 0.014 | 0.014 | 0.007 |

## 3. Do attention weights show what matters? Only partly

The rank correlation within a row between attention and the effect of hiding a bucket has a median of 0.50, 0.41 and 0.51 for the three seeds (11,727 rows with at least three buckets). By the wording fixed in the plan, attention **agrees only partly** with importance.

The seeds also spread attention differently although their scores are nearly equal. For example, attention to the newest bucket is 0.16, 0.22 and 0.25. A picture of attention weights should therefore not be shown as an explanation of a decision.

## Limits

- Sections 2 and 3 use a sample: the 1,564 frauds with history and 14,060 other rows with history.
- Hiding a bucket gives the model an input it may rarely have seen.
- PaySim is simulated. This model is **not** the one in LayerNet. The live model was trained on Sparkov, and LayerNet explains its scores with Shapley values, not with attention.

## Checks

The recomputed scores equal the saved ones exactly. Sections 2 and 3 were recomputed from `sample.npz` with separately written code and agree. The history-hidden values in section 1 come from the run itself; row scores for them were not saved, so they were not recomputed separately.

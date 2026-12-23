# Open Research Questions

Questions raised by the evidence, not answered by it. Each states what would answer it. Nothing here is a finding.

| # | Question | Raised by | What would answer it | Needs |
|---|---|---|---|---|
| Q1 | Is the Transformer better than the history-enabled SGD model on PaySim? | EXP-PS-TSEEDS-v1 (interval includes zero) | More comparator seeds (the SGD arm's AP spans 0.043–0.114 while the Transformer's SD is 0.00005), preregistered before running | CPU time only |
| Q2 | Why do Phase 16 current-only seeds 42 and 2026 produce identical test metrics (AP 0.038608, ROC-AUC 0.835572)? | EXP-PS-ABL-v1-REPLAY | Compare the two saved `current_only.joblib` models' coefficients and the seed's effect on the SGD fitting path. Diagnostic only; no re-scoring of test | Read access to existing artifacts (available) |
| Q3 | Why do all three Transformer seeds flag the identical set of 2,376 test frauds? | EXP-PS-TSEEDS-v1 §3 | Inspect the feature tokens of flagged vs missed frauds (e.g. whether flagged frauds share an empty-history pattern) | Diagnostic analysis on saved scores |
| Q4 | How uncertain are the single-run ULB results (74 test positives)? | EXP-ULB-* | Stratified bootstrap of test AP from saved predictions/models (no retraining) | Re-scoring ULB test with saved models |
| Q5 | Does the PaySim temporal signal hold on a non-synthetic dataset with real entity history? | All PaySim claims are synthetic | A qualified dataset (blocker B2) and a new preregistered experiment | Owner dataset decision |
| Q6 | Are the models' scores calibratable to usable probabilities, and at what alert volume? | Product integration (`MODEL_SERVING_CONTRACT_v1.md`) | Calibration on validation (Platt/isotonic), reported on test with reliability curves | A product-relevant dataset first |
| Q7 | What does the PaySim Transformer attend to? | Interpretability for the paper | Attention/ablation analysis by history position | Saved models (available) |

## Answers so far (2026-12-23)

| # | State | Answer | Evidence |
|---|---|---|---|
| Q1 | Answered for the PaySim split | Yes: +0.046 AP over 30 new SGD seeds; the 97.5% intervals over seeds (0.030 to 0.062) and over test days (0.029 to 0.073) both exclude zero. Used, simulated test period; linear comparator | `ml/reports/paysim-sgd-seeds-v2.md` |
| Q2 | Answered | Different models that rank the test rows in the same order; not a copied file | `ml/reports/open-question-diagnostics-v1.md` |
| Q3 | Answered (descriptive) | All seeds find the same simulator pattern: no recipient history, and a transfer or a large cash-out | same |
| Q4 | Answered | 95% intervals of about ±0.09 to 0.11 around each supervised or ensemble AP | same |
| Q5 | Blocked | No suitable real dataset. IEEE-CIS needs an identity check the owner declined, and has no customer identifier. Elliptic++ was downloaded and checked on 2026-12-23: too few illicit transactions have earlier wallet activity | `DATASET_REGISTER.md` |
| Q6 | Answered for Sparkov only | Platt scores: test ECE 0.00041 on simulated data; Review threshold 3.65 alerts per 1,000. Not checked on product traffic | `ml/reports/sparkov-account-transformer-v1.md`, `ml/reports/sparkov-fyp-evaluation-v1.md` |
| Q7 | Answered (descriptive) | The newest history bucket matters most; history mainly removes false alarms; attention weights agree only partly with importance | `ml/reports/paysim-transformer-attention-v1.md` |

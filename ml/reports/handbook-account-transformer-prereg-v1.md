# Preregistration: account history on an unused simulated dataset (R-17, P-6)

**Experiment ID:** `handbook-account-transformer-v1`. **Written:** 2026-12-23, before the dataset was generated. The commit that adds this file also adds the code; the runner refuses to start if either has uncommitted changes.

## Why

R-17 asks whether the finding that history helps repeats on a later period of data that no experiment has seen. Every PaySim and Sparkov period has been used. The owner chose the Fraud Detection Handbook simulator on 2026-12-23 (decision DR-03).

## Data

- Generated on this machine by `ml/src/layernet_ml/handbook_data.py` with seed 20261223, written from the public description in section 3.2 of the Handbook (Le Borgne et al., Université Libre de Bruxelles). The book's code is GPL-3.0 and its text CC BY-SA 4.0; neither its code nor its published data files are used.
- Default size of the book: 5,000 customers, 10,000 terminals, 183 days from 2018-04-01.
- Fraud rules of the book: (1) an amount above 220; (2) two terminals per day are compromised and all their transactions for 28 days are fraud; (3) three customers per day are compromised and a third of their transactions for 14 days have the amount multiplied by five.
- Two details are not in the book's prose and are choices of this implementation: a transaction time outside the day is dropped, and a negative amount is drawn again uniformly between 0 and twice the customer's mean.
- **Acceptance check, fixed now:** the totals must be close to the published ones (transactions within 4%, all fraud 12%, rules 2 and 3 15%, rule 1 40%). Otherwise the run stops before training. The seed will not be changed to pass.
- **Split:** April to July 2018 train, August validation, September test. Histories may reach back over a split boundary; labels of earlier transactions are never inputs.

## Models

Exactly those of `sparkov-account-transformer-v1`, with its code, settings and seeds 42, 123 and 2026 and **no tuning for this dataset**: the account-history Transformer, the same Transformer with history hidden, and XGBoost on history summaries. The simulator has no channel, so the channel is "unknown" for every row. The terminal is not an input.

## Order

1. Generate and check the data. 2. Train on the training period; choose the epoch, the number of trees and each threshold (maximum F1) on validation. 3. Freeze the thresholds. 4. Score the test period once.

If the computer stops before step 3, the run may be continued: finished models are kept, an unfinished model is trained again from its start with the same seed. After step 3 nothing may be repeated.

## Analysis

Main measure: test Average Precision (AP) over all frauds.

- **Main comparison:** Transformer with history minus without history.
- **Second comparison:** Transformer minus XGBoost with history summaries.
- For each: 95% Student-t interval over the three seeds, and a 95% bootstrap interval over customers (500 draws, seed 20261223).
- **Decision rule:** a difference is established *on this simulated dataset* only if both intervals exclude zero on the same side. This is the rule of the Sparkov study.
- **R-17 counts as completed when the run finishes by this plan, whatever the result.** The finding "repeats" only if the main comparison is established in favour of history.

Descriptive only: recall and AP for each fraud rule against legitimate rows; and the live LayerNet model (trained on Sparkov) applied without any change, with its own review threshold.

## Expected beforehand

- In the published data about 62% of the frauds come from rule 2. They look normal for the customer, and the terminal is not an input, so **no model here can be expected to find them**. AP over all frauds will therefore be limited to well below 1. This is a property of the inputs, and it applies to the live LayerNet model as well.
- History should help mainly with rule 3, where the amount is unusual for that customer. Rule 1 needs only the amount.
- The live model learned other patterns and amounts, so it may do poorly here.

## Limits

This is a second simulator, not real transactions, and its rule 3 favours models that know a customer's usual amount. A positive result shows that the finding is not peculiar to one simulator. It says nothing about real bank traffic, and it does not answer Q5, which needs real data.

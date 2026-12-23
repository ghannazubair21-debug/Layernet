# Analysis plan: what the PaySim Transformer attends to (Q7)

**Experiment ID:** `paysim-transformer-attention-v1`. **Written:** 2026-12-23, before the analysis code was run on data. The runner refuses to start if this plan or the code has uncommitted changes.

**Type:** descriptive. It uses the three saved models of `paysim-transformer-seeds-v1` and the test period, which was opened long ago. Nothing is trained or selected, and no performance claim follows from it. Known beforehand (Q3): the frauds the model flags have no earlier recipient history.

## Questions and measures

The model has one encoder layer. Its output is read from the current transaction's position, so the attention of that position is the only attention that reaches the score.

1. **Where does attention go?** Mean attention of the current transaction to itself, per head, for fraud and other rows; mean attention to each history bucket by recency.
2. **Does each bucket matter?** Change of the logit when one history bucket is hidden, by recency (mean absolute change).
3. **Does attention show importance?** For rows with at least three buckets, the Spearman rank correlation within the row between attention (mean of heads) and the absolute change from question 2: median and quartiles. Median of at least 0.7 will be described as "broadly agrees", below 0.3 as "does not show importance", otherwise "agrees only partly".
4. **Does the model use history at all?** Test AP, and flagged frauds and other rows at the frozen thresholds, with all history hidden, against the saved result.

**Rows:** questions 1 to 3 use every test fraud that has history and every 50th other test row (by position) that has history. Question 4 uses all test rows. All three seeds are reported.

**Check:** the scores recomputed for the sample must agree with the saved scores within 0.0001, or the run stops.

## Limits

Hiding a bucket gives the model an input it may rarely have seen. Attention weights are not an explanation by themselves. PaySim is simulated; the live LayerNet model is a different Transformer trained on Sparkov, and nothing here describes it.

# DR-10 — thesis wording to paste (approved 2026-12-11: integrated, synthetic-only)

Do not edit the Word files in `report/output` in place; paste these into a new copy.

**Abstract / contribution sentence**

> LayerNet scores new transactions with a small account-history Transformer that reads the current transaction together with up to 32 earlier transactions of the same account. The model is trained and evaluated only on the synthetic Sparkov card-transaction dataset, under a preregistered protocol with chronological splits, three seeds and validation-only selection.

**Results sentence**

> On the held-out synthetic test period the Transformer reached an average precision of 0.841 ± 0.025, against 0.826 ± 0.002 for XGBoost on account-history aggregates; no difference between the two is established, because the seed interval includes zero. Removing the account history lowered the Transformer's average precision to 0.463, an effect that excludes zero on both the seed and the account-bootstrap intervals.

**Limitations sentence**

> All results are on synthetic data. Performance on real bank traffic is not measured, the model scores only USD purchases on Web, POS or unspecified channels, and its score is not a calibrated fraud probability.

Source of every number: `ml/reports/sparkov-account-transformer-v1.md`.

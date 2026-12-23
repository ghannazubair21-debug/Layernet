# LayerNet future scope v1

**Date:** 2026-12-22. **Updated:** 2026-12-23 (item 5). **Status:** ideas only. Nothing here is built, approved or evaluated, and no result is implied. The thesis summarises this list in Section 6.3.

Effort is a rough size for a student team that knows this code: **S** = days, **M** = weeks, **L** = a project of its own. "Cost" names what would have to be paid for or obtained, not a price.

## Recommended order

| # | Item | Why it matters | Builds on | Needs | Cost | Effort |
|---|---|---|---|---|---|---|
| 1 | **Learning from case outcomes** | Closed cases already say confirmed fraud, not fraud or inconclusive. Comparing them with the model's decisions gives the first evidence from real use: precision of the alerts and which kinds are wrong | `investigation_cases.disposition` and the stored assessments | Enough closed cases; a written rule for when a case counts as a label | None | S |
| 2 | **Analyst study of the explanations** | Section 5.11 shows the explanations match the model, not that they help people. A small controlled study (with and without reasons; time and accuracy) would answer it | "Why this score" and the review queue | Volunteers, ethics approval, prepared cases | Volunteer time | M |
| 3 | **Drift monitoring** | Warns when new data stops looking like the training data, before the scores become misleading | Stored inputs, the monthly method of Section 5.9 | A preregistered measure and alert limit | None | S–M |
| 4 | **Automatic feed from a payment system** | Removes the file step: transactions arrive by API or webhook | The `api-ingest` source type in the data contract and the upload service | API keys per client, idempotency, its own rate limits | Hosting usage | M |
| 5 | **Evaluation on real data** (Q5) | The history finding repeated on a second simulator (R-17, 2026-12-23), but no real card data with customer identities has been tested, and the live model did not transfer to the second simulator | The preregistration and evaluation code | Real transactions with fraud labels and account identities; no suitable public card dataset was found | Access to data | M |
| 6 | **Counterparty and shared-device links** | Shows accounts that share a recipient or device, a common sign of mule accounts. A graph model could be studied later | `device_ref`; a counterparty column (DR-05) | Data that contains recipients or devices; a privacy review | None at this scale | M–L |
| 7 | **Wider input coverage** (PKR, transfers, wallets) | Today only USD purchases can be scored | The eligibility contract of the served model | Labelled representative data. New code alone cannot do this, and converting currencies would not either | Access to data | L |
| 8 | **Alert budget setting** | Lets a team choose how many alerts a day it can handle, and see the precision and recall that go with it | Validation scores and frozen thresholds | The trade-off table from validation data; an audited setting | None | S |

## Production work, not research

Clerk production instance and domain, a separate database per environment, a final retention policy, monitoring and backups, audited export and deletion (D6, D8), and the signed-in browser suite in continuous integration (DR-07). Public production stays **NO-GO** until the owner closes the items in `docs/architecture/PERFORMANCE_AND_READINESS_v1.md`.

## Considered and not recommended

- **Converting other currencies to USD so they can be scored.** It would give every transaction a number, but the model has never seen such data, so the number would mean nothing.
- **Blocking payments automatically.** The model was tested only on simulated data. A person must decide.
- **Retraining automatically on analyst decisions.** Analysts see mostly flagged transactions, so the labels are biased. Item 1 has to measure this first.
- **A larger model.** No experiment here shows that size is the limit; the comparison with XGBoost was inconclusive.

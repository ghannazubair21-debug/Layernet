# LayerNet — viva / defence notes v1 (draft, updated 2026-12-23)

For the group's preparation. Every number names its source; if a source and this file disagree, the source wins. Nothing here is a claim about real bank traffic: ULB is anonymised real card data from two days in 2013; PaySim and Sparkov are **simulated**.

## 1. One-paragraph contribution

LayerNet is a reproducible, explainable and audited **serving and investigation pipeline** for transaction fraud triage: a preregistered account-history Transformer trained on synthetic Sparkov card data is exported with pinned hashes and evaluated in the TypeScript application itself, every score carries an exact Shapley explanation and history evidence, and analysts upload or enter transactions, take the urgent ones from a review queue and work cases in role-based, audited workspaces. The contribution is the pipeline and the honesty of its evidence, not a new state-of-the-art model.

## 2. Questions to expect

| Question | Short answer | Source |
|---|---|---|
| Does your Transformer beat XGBoost? | No difference was established. Test AP 0.8413 ± 0.0248 (3 seeds) vs 0.8264; seed interval for the difference [−0.051, 0.081] includes zero. | `ml/reports/sparkov-account-transformer-v1.md` |
| Then why use it? | It serves from one exported weight file inside the app with exact per-score explanations, and account history clearly helps it: no-history ablation AP 0.4626 → 0.8413, difference interval [0.320, 0.438]. | same |
| Is the score a fraud probability? | No. Platt-calibrated on synthetic validation data and recorded as `uncalibrated-model-score`; it is a priority signal for review. | `docs/ml/MODEL_SERVING_CONTRACT_v2.md` |
| What does it score? | Only USD Purchase transactions on Web, POS or no channel with an account reference; everything else is "model unavailable". No fallback rules. | contract v2, `lib/ml/eligibility.ts` |
| How do you know the app's model equals the trained one? | Bundle file SHA-256 pinned in `active.json`; canonical weight digest checked on load; TypeScript forward pass matches PyTorch on parity fixtures. | `lib/server/ml/modelRegistry.ts`, `lib/ml/__tests__` |
| What happens at the thresholds? | Test, Review: precision 0.819, recall 0.775, 3.65 alerts per 1,000 (0.66 false). Validation precision was 0.876, so it fell on later data. Monthly AP 0.80–0.92, Jun–Dec 2020, overlapping intervals. Served seed's own test AP is 0.8687; 0.8413 is the three-seed mean. | `ml/reports/sparkov-fyp-evaluation-v1.md` |
| Were thresholds tuned on test? | No. Review ≥ 0.560273 (max validation F1) and Block ≥ 0.634924 (validation precision ≥ 0.90) were frozen in `selection-freeze.json` before test labels were read. | source manifest |
| Are the explanations faithful? | Yes, to the model: removing groups in Shapley order lowers the log-odds faster than the exact average of all 120 orders (deletion gain 3.42 [3.37, 3.47] on flagged rows; >99% of rows). This is consistency with the model, **not** usefulness to analysts; no user study was done. | `ml/reports/sparkov-fyp-evaluation-v1.md` |
| Better than the old rules engine? | On Sparkov, yes by far: rules AP 0.045 vs Transformer 0.869 (difference interval [0.805, 0.839]). The rules never scored above 56, so their 60/85 thresholds flagged nothing. They were never fitted to Sparkov; this says nothing about rules engines in general. | same |
| How fast is it? | One laptop (Ryzen 5 7430U): forward pass ~2–3 ms; score + explanation p50 82 ms (1 earlier transaction) to 185 ms (32). Excludes DB/network; not a throughput claim. | same |
| Does it work in Pakistan / on PKR / Raast? | Not evaluated. Future work only, needing real or representative data, PKR handling and regulatory review. | Chapter 6 |
| Why synthetic data? | No public real dataset with account histories and labels was available to the project; PaySim lacked repeat senders; Sparkov has full card timelines. | prereg §"Why this experiment" |
| Must an analyst type every transaction? | No. A CSV file of up to 1,000 rows (1 MB) goes through the same validation, permission checks, audit log and model as a typed one. Rows the model cannot score (other currency, no account, other type or channel) are saved without a score and with the reason. | `docs/architecture/DATA_CONTRACT_v1.md` §10 |
| How does an analyst know what to look at first? | The review queue lists transactions whose latest decision is Block or Review and that are in no case, Block first, then by score, each with its main reason. | `lib/server/db/repository.ts` (`listReviewQueue`) |
| What did the PaySim Transformer learn? | At its threshold, something close to a short rule about the simulator: it flags frauds to a recipient with no history that are transfers, or cash-outs of at least 714,218.48. It misses all 1,564 frauds whose recipient has history. Found after the test set was opened, so descriptive only. | `ml/reports/open-question-diagnostics-v1.md` |
| Two PaySim seeds have identical metrics. A copying error? | No. The two models have different weights but never order two test rows in opposite ways, so every ranking metric is equal. | same |
| Does history really help, or only on one dataset? | It helped on three simulated datasets: PaySim (0.036 → 0.100, 30 seeds), Sparkov (0.463 → 0.841) and the Handbook simulator (0.259 → 0.331). Not shown on real data. | `ml/reports/paysim-sgd-seeds-v2.md`, `ml/reports/sparkov-account-transformer-v1.md`, `ml/reports/handbook-account-transformer-v1.md` |
| Does your live model work on other data? | Not without new training. On the Handbook simulator it flagged none of 2,544 frauds. Part of the reason is that this data has no channel: with POS filled in, it flagged 50 and no false alarms in 12,000 sampled rows. | `ml/reports/handbook-account-transformer-v1.md` |
| Why no real data? | No public card dataset with fraud labels and customer identifiers was found. Real Bitcoin data (Elliptic++) was checked; only 28 of 1,083 illicit test transactions had earlier wallet activity. | `ml/research/DATASET_REGISTER.md` |
| In the demo, what must be entered? | Always choose the channel (Web or POS). Without it the score can be too low. | `ml/reports/handbook-account-transformer-v1.md` |
| How sure are the ULB results? | The test split has only 74 frauds; the 95% bootstrap intervals are in the source. | same |
| Did testing find real problems? | Yes, four late ones; Section 5.3 lists them. The most useful: old rules scores stopped History from loading on the deployed site, which no test on an empty database could show. | `docs/qa/FINAL_VERIFICATION_v1.md` |
| How does it behave under load? | On one laptop with 620 made-up records: 500-record list 249 ms alone, 1.5 s with ten requests at once; no failed request. A short test, not a stress test. | `docs/architecture/PERFORMANCE_AND_READINESS_v1.md` §5 |
| What would you do next? | The ordered list in Section 6.3: first learning from the outcomes of closed cases, then a user study of the explanations and drift monitoring. None of it is built. | `docs/FUTURE_SCOPE_v1.md` |
| Security? | Clerk sessions; every API route re-checks session, workspace membership and permission on the server; origin checks; Postgres-backed rate limits; append-only audit events; database role without DDL. | `docs/architecture/` |
| Is it in production? | It runs on Vercel and Neon for demonstration, but **public production is NO-GO** (Clerk development instance, D5 retention, owner-credential cleanup). | `PERFORMANCE_AND_READINESS_v1.md`, DR-09 |

## 3. Things not to say

- "The Transformer outperforms XGBoost" — not established, on Sparkov or on the second simulator.
- "LayerNet works on any bank's data" — on a second simulator the live model flagged nothing.
- "The model detects fraud in real transactions / in Pakistan" — never tested.
- "The score is the probability of fraud."
- "Explanations help analysts" — no user study.
- "The CSV upload was tested with bank data" — only made-up and synthetic files were used.
- ULB, PaySim and Sparkov numbers in one table as if comparable — different data, splits and targets.

## 4. Group tasks (manual; not done by the agent)

- Turnitin similarity check and report.
- Signatures (supervisor, group members) and the declaration pages.
- Final cover date and submission details.
- Demonstration rehearsal on the deployed site with a signed-in account.

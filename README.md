# LayerNet

LayerNet is a Next.js research prototype for transaction analysis and fraud investigation. New transactions are scored only by a trained account-history Transformer; the stored score, model version and the model's own explanation are shown in Analysis, History, Dashboard, Analytics and Cases.

## Current capabilities and limits

- **Scoring engine:** `layernet-account-transformer.v1`, a small Transformer over the current transaction and up to 32 strictly earlier transactions of the same account (input contract `layernet.account-sequence.v1`). Inference runs on the server in TypeScript (CPU, float64) from a hash-verified serving bundle; see [`docs/ml/MODEL_SERVING_CONTRACT_v2.md`](./docs/ml/MODEL_SERVING_CONTRACT_v2.md).
- **Training data:** the synthetic Sparkov simulated card dataset, preregistered in [`ml/reports/sparkov-account-transformer-prereg-v1.md`](./ml/reports/sparkov-account-transformer-prereg-v1.md). The deployed model is `sparkov-account-transformer-v1+seed42` (results: [`ml/reports/sparkov-account-transformer-v1.md`](./ml/reports/sparkov-account-transformer-v1.md)). On the synthetic Sparkov test period the Transformer reached AP 0.841 ± 0.025 over three seeds; XGBoost on history aggregates reached 0.826 ± 0.002, and no difference between them is established. Removing account history drops the Transformer to AP 0.463. These are results on synthetic data only. If the model file is missing or fails its integrity checks, every new transaction is recorded with "model unavailable" and no score.
- **Scope of the model:** USD Purchase transactions on Web, POS or an unprovided channel, with an account reference. Anything else is recorded but not scored, with the reasons shown. There is no rules fallback.
- **Scores:** a 0–1 Platt-scaled model score (`uncalibrated-model-score` for product traffic: it was calibrated on synthetic validation data only). Decisions come from thresholds selected on validation data. It is not a fraud probability.
- **Explanations:** exact Shapley values over five input groups (amount, time of day, day of week, channel, account history) in log-odds, plus leave-one-out occlusion of each earlier transaction. Attention weights are not used as explanations.
- **CSV upload** (`/upload`): checks a file of up to 1,000 transactions, saves and scores the valid rows with the same model and permissions as a single transaction, and lists every row that was rejected, already saved or not scored, with the reason.
- **Review queue** (`/review-queue`): transactions the model marked Review or Block that are in no case yet, most urgent first, each with its main reason.
- **Historical records:** scores recorded earlier by the retired rules baseline (v1/v1.1, 0–100 heuristic) stay as they were, labelled as historical, and are never averaged or charted with model scores. The database refuses new rules assessments (migration 0005).
- **Assistant:** the Gemini case assistant sees only the stored result and explanation of records the analyst shares; it never produces a score.
- Dashboard and analytics summaries count stored decisions; they are not fraud rates or model evaluation metrics.

## Project structure

- `app/`, `components/` — Next.js UI and routes.
- `lib/` — domain contracts, records client, summaries; `lib/ml/` the TypeScript model runtime (sequence encoding, forward pass, Shapley/occlusion explanations, eligibility); `lib/server/ml/` the model registry and assessment builder.
- `models/account-transformer/` — deployed serving bundles and the `active.json` pointer that pins the deployed bundle's SHA-256.
- `ml/` — Python research pipeline: data intake, training, evaluation and serving-bundle export. It does not bundle data or report results until run on a verified local dataset.
- Tests: Vitest unit, component and database tests (`npm test`), Playwright e2e (`e2e/`), Python unittest (`ml/tests`).

## Development

Install dependencies and run the app:

```bash
npm install
npm run dev
```

Run project checks:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

The ML subproject setup and commands are documented in [`ml/README.md`](./ml/README.md). Do not treat test fixtures as training data or report model metrics unless a real dataset has been validated and an experiment has actually run.

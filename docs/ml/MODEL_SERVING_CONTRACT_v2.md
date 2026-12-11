# Model Serving Contract v2 — account-history Transformer (implemented)

**Status:** IMPLEMENTED on branch `feat/transformer-primary` (2026-12-09). Supersedes v1.
**Owner decision:** the trained Transformer is the only scoring engine for new assessments; the rules baseline no longer scores anything (no fallback). This replaces v1's shadow-first promotion path (§6 of v1).

## 1. Principles (enforced in code)

1. **One engine.** Ingest (`lib/server/transactions/ingest.ts`), legacy import (`legacyImport.ts`) and the dev-only stateless scorer (`app/api/model/score`) all call `buildModelAssessment` (`lib/server/ml/modelAssessment.ts`). Nothing else creates assessments.
2. **No score without a satisfied contract.** Ineligible input or an undeployed/corrupt model yields `model: {status: "unavailable", reasons}` and no assessment row. Nothing is imputed or guessed.
3. **No rules fallback.** The DB constraint `risk_assessments_no_new_rules` (migration 0005) refuses a rules row unless `legacy_import = true`; `RiskAssessmentSchema` enforces the same.
4. **Traceable.** Every model assessment stores `assessor = {kind: "model", family: "temporal-transformer", modelVersion, artifactSha256}` (SHA-256 of the bundle file), `featureSchemaVersion`, `inputSha256` (hash of the exact sequence scored), threshold and explanation.
5. **Explained by the model.** A model assessment must carry an explanation (DB constraint `risk_assessments_model_explained`, schema refinement).

## 2. Serving bundle (`layernet.serving-bundle.v1`)

Written by `ml/src/layernet_ml/account_transformer.py::build_serving_bundle` at the end of the preregistered experiment. JSON with: `modelVersion`, `config`, named float weights, `weightsSha256` (SHA-256 over canonical config JSON + each weight's name, uint32 shape and float64 little-endian values), `calibration {a, b}` (Platt, fit on validation), `thresholds {review, block}` (validation-selected), `referenceToken` (Shapley baseline: training medians of the current-token features, channel = unknown, no history), `eligibility`, `evaluationSummary`, `limitations`.

Deployment: `models/account-transformer/<version>/model.json` plus `models/account-transformer/active.json = {modelVersion, bundle, fileSha256}`. `lib/server/ml/modelRegistry.ts` loads the pointer, checks the file SHA-256, parses the bundle, recomputes `weightsSha256` and checks the version; any mismatch → model unavailable ("fails closed"). `next.config.ts` traces `models/account-transformer/**/*.json` into the API functions.

The export is verified twice: an independent NumPy forward pass against PyTorch on test sequences (Python), and parity fixtures checked by the TypeScript forward pass (`lib/ml/__tests__`; logits within 1e-9).

## 3. Input contract `layernet.account-sequence.v1`

| | |
|---|---|
| Entity | account reference (stored only as an HMAC pseudonym, D4) |
| History | up to 32 strictly earlier transactions of the same account in the same workspace; same-second and later events excluded; labels never used |
| Tokens | 10 features: log1p(amount)/10; UTC hour sin/cos; weekday sin/cos; channel one-hot pos/web/unknown; log1p(hours before current)/10; is_current |
| Eligible | currency USD; type Purchase; channel Web, POS or not provided; account reference present |
| Rejection reasons | recorded per transaction and shown in the UI (e.g. "Currency must be USD (got PKR)."); ineligible earlier transactions are excluded from history and counted by reason |

The restriction follows from the training data (Sparkov: USD card purchases). No currency conversion is performed.

## 4. Score and decision

- `score` = Platt-scaled sigmoid of the logit, on 0–1. `scoreSemantics = "uncalibrated-model-score"`, `calibrationRef = null`: calibration was fitted on synthetic validation data and is not claimed for product traffic.
- Decision: `Block` if score ≥ block threshold, `Review` if ≥ review threshold, else `Clear`. Both thresholds are frozen in `selection-freeze.json` before the test set is opened.

## 5. Explanation (`exact-shapley-feature-groups+history-occlusion.v1`)

- Exact Shapley values over five players (amount, time of day, day of week, channel, account history) in log-odds, from all 32 coalitions; absent players take the bundle's reference token, absent history is masked. The efficiency gap (|Σφ − (f(x) − f(ref))|) is stored.
- History occlusion: the change in logit when each earlier transaction is removed.
- A rationale sentence names the threshold that produced the decision.
- Attention weights are never presented as explanations.

## 6. Failure behaviour

| Situation | Behaviour |
|---|---|
| No `active.json` | `unavailable`: "No trained model is deployed on this server." |
| Hash/version mismatch, malformed bundle | `unavailable`; the model is not loaded |
| Input outside the contract | `unavailable` with every failing reason |
| Success | assessment stored (`mode: "primary"`), returned and displayed with version and explanation |

## 7. Not done

- Deployed: `sparkov-account-transformer-v1+seed42` (file SHA-256 `89b5c71195ab3da8d22da20cec5da2a9fcc9b4f6e63c0bfb2d1450860233bfc1`). `lib/server/ml/__tests__/deployedModel.test.ts` checks that the TypeScript runtime reproduces the Python features, logits and probabilities on the bundle's parity fixtures. Results: `ml/reports/sparkov-account-transformer-v1.md`.
- Performance on real LayerNet workspaces is not measured; the model has only seen synthetic Sparkov data.
- No monitoring of score/decision drift or contract-rejection rates (v1 §7 still applies as a plan).
- No case-disposition labels are used for retraining; promotion/demotion of versions is a manual change to `active.json`.

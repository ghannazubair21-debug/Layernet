# P2 — ML Asset Verification v2 (Phase 5)

**Date:** 2026-11-29. **Builds on:** `P2_ML_INTEGRATION_PLAN_v1.md` (2026-11-27 inventory) and `MODEL_SERVING_CONTRACT_v1.md`.
**Nature of this pass:** read-only. No model was trained or loaded for scoring, and no artifact, manifest, dataset, report, ACL or environment was modified. Hashing ran from a script outside the repository (`python -I`), writing its output outside the repository.

## 1. Summary

| Question | Answer |
|---|---|
| Do the readable ML artifacts match their manifests? | **Yes.** Every recorded file hash that should match a file on disk does, in all 9 readable artifact folders (§2). |
| Is Phase 12 (`paysim-temporal-v1`) verified? | **No. Still unreadable (B1).** Phase 12 is not verified. |
| Is the Transformer seed replication (P2-1) complete? | **Yes**, status COMPLETE with one recorded provenance deviation (D1). Primary comparison: **difference not established** (interval includes zero). |
| Do the ML tests pass? | **Yes, 103/103** (96 at the v1 inventory). |
| Is the ML environment unchanged? | **Yes.** `pip freeze --all` equals `ml/requirements-lock-observed.txt` except the editable install of `layernet_ml` itself. The base interpreter still lives in a tool runtime cache (risk unchanged). |
| Can any model now be integrated into `/analysis`? | **No.** Persistence removed part of blocker B3, but no existing model's input contract can be satisfied by app records (§4). |
| Phase 16 / Phase 17 | **PARTIAL / BLOCKED**, unchanged. |

## 2. Artifact integrity

Method: every 64-hex string anywhere in each `ml/artifacts/*/manifest.json` was looked up among the SHA-256 hashes of all files under `ml/artifacts`, `ml/data`, `ml/src`, `ml/reports`, `ml/research` and the `ml/` root files. Files in each artifact folder whose hash no manifest records were also listed.

| Artifact folder | Recorded hashes matched | Notes |
|---|---:|---|
| `xgboost-v1` | 2 / 2 | |
| `random-forest-v1` | 2 / 2 | |
| `isolation-forest-v1` | 2 / 2 | |
| `ensemble-v1` | 7 / 7 | |
| `ensemble-selectors-v1` | 7 / 7 | |
| `paysim-transformer-seeds-v1` | 13 / 13 | Weights for seeds 42, 123, 2026, test scores/labels, freeze, preregistration, config, source files, dataset archive |
| `paysim-history-ablation-v1` | 24 / 25 | See (a). Each seed's `validation.json` has no recorded hash (b) |
| `paysim-history-ablation-v1-attempt-1-partial` | 16 / 17 | See (a) |
| `paysim-history-ablation-v1-test-replay-v1` | 47 / 48 | See (c). `results.md` and `thesis-notes.md` have no recorded hash (b) |
| `paysim-temporal-v1` (Phase 12) | — | **Access denied** (B1) |

(a) The one unmatched hash is `ml/src/layernet_ml/paysim_ablation.py` *at training time*. The file was later corrected for the test replay; that correction is recorded in the replay manifest (`replay_code_correction`: `training_time_sha256` vs `replay_time_sha256`, with training and feature dependencies stated unchanged), and the current file matches the replay-time hash. Expected, already documented.

(b) Integrity gaps, not mismatches: these files exist but no manifest records their hash, so their content cannot be verified against a record. They were not modified and no hash was added after the fact.

(c) `replay_code_correction.training_time_sha256`, the same pre-correction file as (a).

## 3. Research status (unchanged by this pass)

- **Phase 12 Transformer (PR-AUC 0.1476):** still not re-verifiable against its artifact (B1). The figure is one seed on one synthetic PaySim split; its test prevalence is 5.8× validation prevalence, so cross-split numbers must not be compared (v1 §3).
- **Seed replication (P2-1):** COMPLETE. The Transformer's test AP was higher than the Phase 16 history-enabled SGD model for all three seeds (mean +0.0665), but the preregistered descriptive 95% interval is **[−0.0216, +0.1547] and includes zero, so no difference is established.** The seed-42 reproduction check passed and an independent re-derivation passed 66 checks. Deviation D1 (run launched before the runner was committed; bytes identical) is recorded in the report.
- **Phase 16:** PARTIAL. **Phase 17:** BLOCKED (no qualified dataset).
- All PaySim results are **synthetic** and are not evidence of real-world or real-bank performance.

## 4. Model-to-product contract after persistence

Since v1, the app persists transaction facts in Neon with event time, a keyed-HMAC pseudonymised **sender** `accountRef` and `deviceRef`, immutable assessments, and cases whose **dispositions** are the only label source.

| Requirement (serving contract §3–4) | Now | Still missing |
|---|---|---|
| Persistent pseudonymised entity id | Sender account and device (HMAC) | Recipient / counterparty: not captured |
| Server-side history store with event time | Yes (`transaction_facts`) | — |
| Labels from dispositions only | Source exists | A meaningful number of dispositioned cases; label-time handling in a training extract |
| Chronological, untouched holdout | — | Needs real data volume first |

| Model | Verdict |
|---|---|
| ULB XGBoost / RF / IF / ensemble | **Not satisfiable**: needs `V1`–`V28` PCA components that cannot be derived from analyst-entered fields. |
| PaySim temporal Transformer / SGD | **Not satisfiable**: keyed on the **recipient** (not captured), PaySim's five-type vocabulary (the app's types are different), and PaySim amount units (the app holds real currencies, no FX). |

No mapping of app fields onto these inputs was or will be done. `/benchmark` remains the honest surface for the ULB models.

## 5. Blockers (need the owner)

| # | Blocker | Status | What is needed |
|---|---|---|---|
| B1 | `ml/artifacts/paysim-temporal-v1` unreadable | **Open** | Owner restores read access in an elevated PowerShell (see v1 §5, B1). Claude will not change ACLs. |
| B2 | No qualified dataset for a product-relevant model | **Open** | Dataset decision (real timestamps, persistent identity, labels, chronological holdout, documented permission). Owner decision M2. |
| B3 | Persistent per-entity history | **Partly resolved** | Sender/device history exists. A recipient-keyed model would need counterparty capture (owner decision M1: which entity a product model scores). |
| — | ML environment depends on a tool runtime cache | Open (risk) | Optional: owner installs a standalone Python 3.12 and rebuilds the venv from the lock. Not done here (would change the environment). |

## 6. What Phase 5 can still do without the owner

Nothing that would change a research result or the product's scoring. With B1 cleared, the next step is a read-only hash check of the Phase 12 artifact against its manifest and the Phase 13B replay. Product model integration waits for B2 and M1.

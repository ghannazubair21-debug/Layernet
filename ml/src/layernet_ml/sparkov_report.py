"""Render the Sparkov experiment report from its manifest.

Every number in the report is read from ``manifest.json``; nothing is typed
by hand. Interpretation follows the preregistered rules: a difference is
claimed only if both the seed interval and the account bootstrap interval
exclude zero.

Usage: python -m layernet_ml.sparkov_report <artifact_dir> <report.md>
"""
from __future__ import annotations

import hashlib
import json
import statistics
import sys
from pathlib import Path
from typing import Any

ARMS = ("transformer", "transformer_no_history", "xgboost_history", "logistic_current")
METRICS = (("average_precision", "AP"), ("pr_auc", "PR-AUC"), ("roc_auc", "ROC-AUC"),
           ("precision_at_threshold", "Precision"), ("recall_at_threshold", "Recall"), ("f1_at_threshold", "F1"))


def _f(value: float | None, digits: int = 4) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


def _mean_sd(values: list[float]) -> str:
    if len(values) == 1:
        return _f(values[0])
    return f"{statistics.mean(values):.4f} ± {statistics.stdev(values):.4f}"


def _difference_verdict(seed: dict[str, Any], boot: dict[str, Any]) -> str:
    if seed["interval_includes_zero"] or boot["interval_includes_zero"]:
        return "no difference established (an interval includes zero)"
    return "higher" if seed["mean"] > 0 else "lower"


def deviation_rows(log_text: str, experiment_id: str) -> list[str]:
    """Rows of ``ml/research/DEVIATION_LOG.md`` that name this experiment."""
    return [line for line in log_text.splitlines()
            if line.startswith("| D-") and f"| {experiment_id} |" in line]


def render(manifest: dict[str, Any], deviations: list[str] | None = None, manifest_sha256: str | None = None) -> str:
    ds = manifest["dataset"]
    splits = ds["splits"]
    res = manifest["results"]
    lines: list[str] = []
    add = lines.append
    add("# Sparkov Account-History Transformer v1 — Results")
    add("")
    add(f"**Experiment ID:** `{manifest['experiment_id']}`  ")
    add(f"**Status:** {manifest['status']} (started {manifest['started_at']}, completed {manifest.get('completed_at', '—')})  ")
    add(f"**Preregistration:** `{manifest['preregistration']['path']}` (SHA-256 `{manifest['preregistration']['sha256']}`)  ")
    add(f"**Configuration:** `{manifest['configuration']['path']}` (SHA-256 `{manifest['configuration']['sha256']}`)  ")
    add(f"**Selection freeze:** `selection-freeze.json` (SHA-256 `{manifest['selection_freeze_sha256']}`), written before test labels were used.  ")
    add("**Source of every number:** `manifest.json` in the artifact directory"
        + (f" (SHA-256 `{manifest_sha256}`)" if manifest_sha256 else "") + ", rendered by `layernet_ml.sparkov_report`.")
    add("")
    add("All data are **synthetic** (Sparkov simulator). Nothing here is a claim about real bank traffic.")
    add("")
    add("## Data")
    add("")
    add("| Split | Rows | Fraud | Prevalence | Cards | First event | Last event |")
    add("|---|---:|---:|---:|---:|---|---|")
    for name in ("train", "validation", "test"):
        s = splits[name]
        add(f"| {name} | {s['rows']:,} | {s['fraud']:,} | {s['prevalence'] * 100:.3f}% | {s['accounts']} | {s['first_event']} | {s['last_event']} |")
    add("")
    files = ds["files"]
    add("Files: " + "; ".join(f"`{name}` {info['rows']:,} rows, SHA-256 `{info['sha256']}`" for name, info in files.items()) + ".")
    add(f"Channels (all rows): pos {ds['channel_counts']['pos']:,}, web {ds['channel_counts']['web']:,}, unknown {ds['channel_counts']['unknown']:,}. "
        f"Targets with same-second events excluded from their history: {ds['targets_with_same_second_events_excluded']}.")
    add("Validation and test prevalence differ, so AP/PR-AUC are not compared across splits.")
    add("")
    add("## Test results by arm (thresholds frozen on validation)")
    add("")
    add("Mean ± sample SD over seeds 42, 123, 2026 (logistic: one run).")
    add("")
    add("| Arm | " + " | ".join(label for _, label in METRICS) + " |")
    add("|---|" + "---:|" * len(METRICS))
    for arm in ARMS:
        runs = res[arm]
        add(f"| `{arm}` | " + " | ".join(_mean_sd([r["test"][key] for r in runs]) for key, _ in METRICS) + " |")
    add("")
    add("### Per run")
    add("")
    add("| Arm | Seed | Val AP | Test AP | Test PR-AUC | Test ROC-AUC | Threshold | Test TP / FP / FN / TN |")
    add("|---|---:|---:|---:|---:|---:|---:|---|")
    for arm in ARMS:
        for r in res[arm]:
            t = r["test"]
            add(f"| `{arm}` | {r['seed'] if r['seed'] is not None else '—'} | {_f(r['validation']['average_precision'])} | {_f(t['average_precision'])} | "
                f"{_f(t['pr_auc'])} | {_f(t['roc_auc'])} | {t['threshold']:.6g} | {t['true_positives']:,} / {t['false_positives']:,} / {t['false_negatives']:,} / {t['true_negatives']:,} |")
    add("")
    add(f"Test prevalence is {splits['test']['prevalence'] * 100:.3f}%: a random ranking has AP ≈ {splits['test']['prevalence']:.4f}.")
    add("")
    add("## Comparisons (test AP)")
    add("")
    add("| Comparison | Per-seed differences | Mean | Seed t-interval 95% | Bootstrap mean | Account bootstrap 95% | Verdict |")
    add("|---|---|---:|---|---:|---|---|")
    boot = manifest["comparisons_bootstrap"]["comparisons"]
    for key, seed in manifest["comparisons_seed_level"].items():
        b = boot[key]
        add(f"| {key} | {', '.join(_f(v) for v in seed['per_seed'])} | {_f(seed['mean'])} | [{_f(seed['t_interval_95'][0])}, {_f(seed['t_interval_95'][1])}] | "
            f"{_f(b['mean'])} | [{_f(b['percentile_95_interval'][0])}, {_f(b['percentile_95_interval'][1])}] | {_difference_verdict(seed, b)} |")
    add("")
    add(f"Bootstrap: {manifest['comparisons_bootstrap']['method']}, {manifest['comparisons_bootstrap']['resamples']} resamples (seed {manifest['comparisons_bootstrap']['seed']}). "
        "The seed interval is descriptive (df = 2); three seeds on one synthetic test file are not independent datasets, so no significance claim is made.")
    add("")
    served = manifest["served_model"]
    add("## Served model")
    add("")
    add(f"- Version `{manifest['serving_bundle']['model_version']}` (seed {served['seed']}, chosen by highest validation AP among Transformer seeds).")
    add(f"- Platt calibration on validation logits: a = {served['calibration']['a']:.6f}, b = {served['calibration']['b']:.6f}.")
    add(f"- Review threshold {served['review_threshold']:.6f} (max validation F1); block threshold "
        f"{_f(served['block_threshold'], 6) if served['block_threshold'] is not None else 'none (validation precision never reached 0.90)'}.")
    add(f"- Bundle `{manifest['serving_bundle']['path']}`: file SHA-256 `{manifest['serving_bundle']['file_sha256']}`, weights SHA-256 `{manifest['serving_bundle']['weights_sha256']}`.")
    add("")
    add("### Threshold study")
    add("")
    add("| Split | Threshold | Precision | Recall | F1 | TP / FP / FN |")
    add("|---|---|---:|---:|---:|---|")
    for split in ("validation", "test"):
        for name in ("review", "block"):
            m = served.get(f"{split}_at_{name}")
            if m is None:
                continue
            add(f"| {split} | {name} ({m['threshold']:.4f}) | {_f(m['precision_at_threshold'])} | {_f(m['recall_at_threshold'])} | {_f(m['f1_at_threshold'])} | "
                f"{m['true_positives']:,} / {m['false_positives']:,} / {m['false_negatives']:,} |")
    add("")
    add("### Calibration")
    add("")
    add("| Scores | Brier | Log loss | ECE (equal-mass, 10 bins) | Top 0.1%: mean predicted / observed |")
    add("|---|---:|---:|---:|---|")
    for label, key in (("Platt, validation", "calibration_validation"), ("Platt, test", "calibration_test"), ("Raw sigmoid, test", "uncalibrated_sigmoid_test")):
        c = served[key]
        add(f"| {label} | {c['brier']:.6f} | {c['log_loss']:.6f} | {c['expected_calibration_error_equal_mass_10']:.6f} | "
            f"{c['top_0_1_percent']['mean_predicted']:.4f} / {c['top_0_1_percent']['observed_rate']:.4f} |")
    add("")
    add("Reliability (Platt, test; equal-mass bins):")
    add("")
    add("| Bin | Rows | Mean predicted | Observed rate |")
    add("|---:|---:|---:|---:|")
    for i, row in enumerate(served["calibration_test"]["reliability_equal_mass_10"], 1):
        add(f"| {i} | {row['rows']:,} | {row['mean_predicted']:.5f} | {row['observed_rate']:.5f} |")
    add("")
    add("Calibration was fitted on synthetic validation data. The app shows this Platt score but records its semantics as `uncalibrated-model-score`, because the calibration has not been checked on product traffic.")
    add("")
    add("## Training")
    add("")
    add("| Arm | Seed | Selected epoch | Selected val AP | Epoch val APs | Seconds (all epochs) |")
    add("|---|---:|---:|---:|---|---:|")
    for arm in ("transformer", "transformer_no_history"):
        for r in manifest["training"]["runs"][arm]:
            add(f"| `{arm}` | {r['seed']} | {r['selected_epoch']} | {_f(r['selected_validation_average_precision'])} | "
                f"{', '.join(_f(e['validation_average_precision']) for e in r['epochs'])} | {sum(e['seconds'] for e in r['epochs']):.0f} |")
    for r in manifest["training"]["runs"]["xgboost_history"]:
        add(f"| `xgboost_history` | {r['seed']} | {r['best_iteration'] + 1} trees | — | — | — |")
    add("")
    add("Seconds are wall-clock and include any time the host was suspended (see Deviations).")
    add(f"Transformer parameters: {manifest['training']['runs']['transformer'][0]['parameters']:,}. Environment: {json.dumps(manifest['environment'])}.")
    add("")
    add("## Interpretation (preregistered rules)")
    add("")
    primary = manifest["comparisons_seed_level"]["transformer - xgboost_history"]
    primary_boot = boot["transformer - xgboost_history"]
    ablation = manifest["comparisons_seed_level"]["transformer - transformer_no_history"]
    ablation_boot = boot["transformer - transformer_no_history"]
    add(f"- **Primary (Transformer vs XGBoost on history aggregates):** {_difference_verdict(primary, primary_boot)}.")
    add(f"- **Ablation (history vs no history):** {_difference_verdict(ablation, ablation_boot)}.")
    add("- The Transformer serves because it consumes the account-history contract the product needs. That is not a claim that it beats the baselines.")
    add("- Results apply only to this synthetic simulation; the model is limited to USD purchases on Web/POS/unprovided channels with an account reference.")
    add("")
    add("## Deviations")
    add("")
    if deviations:
        add("From `ml/research/DEVIATION_LOG.md` (append-only; the log is authoritative):")
        add("")
        add("| ID | Date found | Experiment | Type | What happened | Effect on results | Status |")
        add("|---|---|---|---|---|---|---|")
        lines.extend(deviations)
    else:
        add("None recorded in `ml/research/DEVIATION_LOG.md`.")
    add("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> None:
    args = argv if argv is not None else sys.argv[1:]
    artifact_dir, report = Path(args[0]), Path(args[1])
    raw = (artifact_dir / "manifest.json").read_bytes()
    manifest = json.loads(raw.decode("utf-8"))
    if manifest.get("status") != "COMPLETE":
        raise SystemExit("The experiment is not complete; no report is written.")
    log = Path(args[2]) if len(args) > 2 else Path("ml/research/DEVIATION_LOG.md")
    deviations = deviation_rows(log.read_text(encoding="utf-8"), manifest["experiment_id"]) if log.is_file() else []
    report.write_text(render(manifest, deviations, hashlib.sha256(raw).hexdigest()), encoding="utf-8")


if __name__ == "__main__":
    main()

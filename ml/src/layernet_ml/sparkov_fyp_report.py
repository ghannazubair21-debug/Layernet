"""Renders ml/reports/sparkov-fyp-evaluation-v1.md from the run manifests only (no number is typed by hand).

    python -m layernet_ml.sparkov_fyp_report \
        --evaluation ml/artifacts/sparkov-fyp-evaluation-v1-run3/manifest.json \
        --latency ml/artifacts/sparkov-runtime-latency-v1-run2/manifest.json \
        --output ml/reports/sparkov-fyp-evaluation-v1.md
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from .sparkov_data import sha256_file


def _f(value: float | None, digits: int = 4) -> str:
    return "—" if value is None else f"{value:.{digits}f}"


def _i(value: int) -> str:
    return f"{value:,}"


def _interval(pair: list[float], digits: int = 4) -> str:
    return f"[{pair[0]:.{digits}f}, {pair[1]:.{digits}f}]"


def _point_row(name: str, point: dict[str, Any]) -> str:
    return (f"| {name} | {_i(point['tp'])} | {_i(point['fp'])} | {_i(point['fn'])} | {_i(point['tn'])} | {_f(point['precision'])} | "
            f"{_f(point['recall'])} | {_f(point['false_positive_rate'], 6)} | {_f(point['alerts_per_1000'], 3)} | {_f(point['false_alerts_per_1000'], 3)} |")


POINT_HEADER = ("| Operating point | TP | FP | FN | TN | Precision | Recall | FPR | Alerts / 1,000 | False alerts / 1,000 |\n"
                "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")


def render(evaluation_path: Path, latency_path: Path) -> str:
    ev = json.loads(evaluation_path.read_text(encoding="utf-8"))
    lat = json.loads(latency_path.read_text(encoding="utf-8"))
    r = ev["results"]
    e5, e7, e4, e2 = r["e5"], r["e7"], r["e4"], r["e2"]
    out: list[str] = []
    w = out.append
    w("# Sparkov FYP evaluation v1 — E2, E4, E5, E6, E7")
    w("")
    w(f"**Experiment:** `{ev['experiment_id']}`. **Preregistration:** `{ev['preregistration']['path']}` (SHA-256 `{ev['preregistration']['sha256']}`). "
      f"**Configuration:** SHA-256 `{ev['configuration']['sha256']}`. **Run:** {ev['started_at']} → {ev['completed_at']}, git `{ev['git_head'][:7]}` (working tree; see deviations). "
      f"**Manifests:** `{evaluation_path.as_posix()}` (SHA-256 `{sha256_file(evaluation_path)}`), `{latency_path.as_posix()}` (SHA-256 `{sha256_file(latency_path)}`). "
      "Every number below is copied from those manifests by `ml/src/layernet_ml/sparkov_fyp_report.py`.")
    w("")
    w("**Scope.** Post-hoc evaluation of the frozen served model of `sparkov-account-transformer-v1` (seed 42). Nothing was trained, tuned or re-selected. "
      "Sparkov is simulated card data: no result here is a claim about real bank traffic, other currencies or transaction types, or Pakistan.")
    w("")
    w("**Runs and deviations.** The first launch failed with `MemoryError` in the E4 bootstrap before writing any result (D-013); the second was stopped before E2 to lower the E2 batch size (D-014). "
      "Both folders are preserved. The numbers below come from the third run; every step is deterministic and nothing was selected on test. "
      f"Its validation-only rules threshold equals the first run's: see `selection-freeze.json` (threshold {e4['freeze']['rules_validation_max_f1_threshold']:.0f}).")
    w("")

    w("## E5 — operating point at the frozen thresholds")
    w("")
    t = e5["test"]
    w(f"Test period: {_i(t['review']['rows'])} transactions, prevalence {_f(t['review']['prevalence'], 5)} ({_i(t['review']['tp'] + t['review']['fn'])} fraud). "
      f"Recomputed confusion counts equal the source manifest: **{e5['test_matches_source_manifest']['all_equal']}**. "
      f"Validation AP recomputed from the saved weights: {_f(e5['validation_average_precision_recomputed'])}.")
    w("")
    w(POINT_HEADER)
    for split in ("validation", "test"):
        for name in ("review", "block"):
            point = e5[split][name]
            w(_point_row(f"{split.capitalize()}, {name.capitalize()} ≥ {point['threshold_probability']:.6f}", point))
    w("")
    w("FPR = FP / (FP + TN). Alerts per 1,000 = (TP + FP) / N × 1,000. Thresholds were chosen on validation in the source study; none was chosen here.")
    w("")

    w("## E7 — test Average Precision by calendar month")
    w("")
    w("| Month | Rows | Fraud | Prevalence | First event | Last event | AP | 95% account bootstrap | Lift | Recall at Review | Supported (≥ 30 fraud) |")
    w("|---|---:|---:|---:|---|---|---:|---|---:|---:|---|")
    for m in e7["months"]:
        ap = m.get("average_precision")
        boot = m.get("account_bootstrap")
        w(f"| {m['month']} | {_i(m['rows'])} | {_i(m['fraud'])} | {_f(m['prevalence'], 5)} | {m['first_event'] or '—'} | {m['last_event'] or '—'} | {_f(ap)} | "
          f"{_interval(boot['percentile_95_interval']) if boot else '—'} | {_f(m.get('lift_over_prevalence'), 1)} | "
          f"{_f(m['review']['recall']) if 'review' in m else '—'} | {'yes' if m['supported'] else '**no**'} |")
    w("")
    w(f"Test rows outside the listed months: {e7['test_rows_outside_listed_months']}. June 2020 covers only the last days of the month (the test file starts 2020-06-21). "
      "Monthly intervals overlap heavily wherever they do; no trend test was preregistered and none is claimed.")
    w("")

    w("## E4 — retired rules baseline vs the served Transformer")
    w("")
    w(f"Rules code recovered byte-exact from `{e4['rules_commit'][:7]}` (SHA-256: " + ", ".join(f"`{k}` `{v[:12]}…`" for k, v in e4["recovered_files_sha256"].items()) + "), executed as TypeScript; never restored to the application.")
    w("")
    ap = e4["test_average_precision"]
    boot = e4["bootstrap"]["comparisons"]["transformer_served - rules"]
    w(f"| Model | Test AP |\n|---|---:|\n| Rules baseline v1.1 (integer score 0–100) | {_f(ap['rules'])} |\n| Served Transformer (seed 42) | {_f(ap['transformer_served'])} |")
    w("")
    w(f"Difference (Transformer − rules), account-cluster bootstrap ({boot['resamples_used']} resamples): mean {_f(boot['mean'])}, 95% interval {_interval(boot['percentile_95_interval'])}; "
      f"interval includes zero: **{boot['interval_includes_zero']}**.")
    w("")
    fz = e4["freeze"]
    w(f"Validation-only threshold (max F1), frozen at {fz['frozen_at']}: **{fz['rules_validation_max_f1_threshold']:.0f}**; rules validation AP {_f(fz['rules_validation_average_precision'])}.")
    w("")
    w(POINT_HEADER)
    labels = {"rules_historical_review_60": "Rules, historical Review ≥ 60", "rules_historical_block_85": "Rules, historical Block ≥ 85",
              "rules_validation_max_f1": "Rules, validation max-F1 threshold", "transformer_review": "Transformer, Review (E5)"}
    for key, label in labels.items():
        w(_point_row(label, e4["test_operating_points"][key]))
    w("")
    dist = e4["test_score_distribution"]
    w(f"The rules score takes {len(dist)} distinct values on test (min {min(map(int, dist))}, max {max(map(int, dist))}).")
    w("")

    w("## E2 — explanation faithfulness (deletion and insertion)")
    w("")
    w(f"Full-coalition logits reproduce the stored test scores (max |Δ| {e2['parity_max_abs_logit']:.2e}); Shapley efficiency gap max {e2['efficiency_max_abs']:.2e}.")
    w("")
    w("Mean |Shapley| (log-odds) and share of rows where the player ranks first: " + "; ".join(
        f"{p} {e2['mean_abs_shapley'][p]:.3f} / {e2['top_player_share'][p]:.3f}" for p in e2["mean_abs_shapley"]) + ".")
    w("")
    for space in ("logit", "probability"):
        w(f"### {('Log-odds (primary)' if space == 'logit' else 'Calibrated probability (secondary)')}")
        w("")
        w("| Subset | Rows | Deletion area: Shapley / expected random / seeded random | Deletion gain (95% CI) | Rows with gain > 0 | Insertion area: Shapley / expected / seeded | Insertion gain (95% CI) | Rows with gain > 0 |")
        w("|---|---:|---|---|---:|---|---|---:|")
        for subset, s in e2[space].items():
            d, i = s["deletion_area"], s["insertion_area"]
            dg, ig = s["deletion_gain_vs_expected"], s["insertion_gain_vs_expected"]
            digits = 4 if space == "logit" else 6
            w(f"| {subset} | {_i(s['rows'])} | {_f(d['shapley'], digits)} / {_f(d['random_expected'], digits)} / {_f(d['random_seeded'], digits)} | "
              f"{_f(dg['mean'], digits)} {_interval(dg['percentile_95_interval'], digits)} | {_f(s['share_rows_deletion_beats_expected'], 3)} | "
              f"{_f(i['shapley'], digits)} / {_f(i['random_expected'], digits)} / {_f(i['random_seeded'], digits)} | "
              f"{_f(ig['mean'], digits)} {_interval(ig['percentile_95_interval'], digits)} | {_f(s['share_rows_insertion_beats_expected'], 3)} |")
        w("")
    w("Gain is measured against the exact expectation over all 120 player orders; positive means the Shapley ranking moves the score faster than chance. "
      "With exact Shapley values over the same value function this is expected unless players interact strongly, so the result describes the explanation's internal consistency with the model, "
      "**not** its usefulness to analysts (no user study was done).")
    w("")

    w("## E6 — TypeScript runtime latency (inference only)")
    w("")
    env = lat["environment"]
    w(f"Node {env['node']} (V8 {env['v8']}), {env['platform']}, {env['cpu_model'].strip()}, {env['logical_cpus']} logical CPUs, {env['total_memory_gib']} GiB; {env['runner']}. "
      f"Model {lat['model']['version']}. Bundle load + verification (n = {lat['model_load_and_verify']['n']}): p50 {_f(lat['model_load_and_verify']['p50_ms'], 1)} ms, p95 {_f(lat['model_load_and_verify']['p95_ms'], 1)} ms.")
    w("")
    w("| History length | Forward pass p50 / p95 (ms) | Score + explain p50 / p95 (ms) | Forward passes in score + explain |")
    w("|---:|---|---|---:|")
    for row in lat["by_history_length"]:
        if row["historyLength"] in (1, 2, 4, 8, 12, 16, 20, 24, 28, 32):
            w(f"| {row['historyLength']} | {_f(row['forward']['p50_ms'], 2)} / {_f(row['forward']['p95_ms'], 2)} | "
              f"{_f(row['scoreAndExplain']['p50_ms'], 1)} / {_f(row['scoreAndExplain']['p95_ms'], 1)} | {row['forwardPassesInScoreAndExplain']} |")
    w("")
    w("All 32 lengths are in the manifest. Protocol: " + ", ".join(f"{k} = {v}" for k, v in lat["protocol"].items() if k != "historyLengths") + ". "
      "Excludes database reads, HTTP, authentication and serverless cold start. One laptop, one process: **not** a throughput or bank-scale claim. "
      "The first E6 run was interrupted by system sleep and is preserved but not used (deviation D-012).")
    w("")
    return "\n".join(out) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--evaluation", type=Path, default=Path("ml/artifacts/sparkov-fyp-evaluation-v1-run3/manifest.json"))
    parser.add_argument("--latency", type=Path, default=Path("ml/artifacts/sparkov-runtime-latency-v1-run2/manifest.json"))
    parser.add_argument("--output", type=Path, default=Path("ml/reports/sparkov-fyp-evaluation-v1.md"))
    args = parser.parse_args()
    args.output.write_text(render(args.evaluation, args.latency), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()

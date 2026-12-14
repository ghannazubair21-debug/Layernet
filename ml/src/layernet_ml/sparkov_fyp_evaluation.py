"""Preregistered post-hoc evaluation of the frozen Sparkov account-history Transformer.

Experiment ``sparkov-fyp-evaluation-v1`` (preregistration:
``ml/reports/sparkov-fyp-evaluation-prereg-v1.md``). It trains nothing and
changes no model, feature, split or threshold of ``sparkov-account-transformer-v1``.

* **E5** operating point of the served model at the frozen Review and Block thresholds.
* **E7** test Average Precision per calendar month.
* **E4** the retired LayerNet rules baseline (recovered byte-exact from Git and
  executed as TypeScript) against the served model on the same split.
* **E2** deletion and insertion faithfulness of the served explanation's exact
  Shapley values over its five players.

E6 (TypeScript runtime latency) is a separate harness:
``scripts/ml/runtime-latency.eval.ts``.
"""
from __future__ import annotations

import hashlib
import itertools
import json
import math
import os
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import torch
from sklearn.metrics import average_precision_score

from .account_sequence import FEATURE_GROUPS, gather_batch
from .account_transformer import AccountTransformer, TransformerConfig
from .sparkov_data import SPLIT_CODES, SparkovData, load_sparkov, sha256_file
from .sparkov_experiment import account_bootstrap, apply_platt, select_f1_threshold

EXPERIMENT_ID = "sparkov-fyp-evaluation-v1"
SOURCE_EXPERIMENT = "sparkov-account-transformer-v1"
SERVED_SEED = 42
SERVED_SCORE_KEY = "transformer_0"  # seeds (42, 123, 2026) in order; index 0 is the served seed
PLAYERS: tuple[str, ...] = ("amount", "time_of_day", "day_of_week", "channel", "history")
RULES_COMMIT = "91d5bf569b689b6e787e64835f319aa8049eb3e0"  # parent of 4a73959, the commit that retired the rules engine
RULES_BLOBS = {
    "lib/fraudAnalysis.ts": "f10d608377bb78d9a75c29991fa1229937ab4e8b",
    "lib/riskBands.ts": "930e741521e28fe85fb16660286bcbcf7994f7c6",
    "lib/currency.ts": "44221161bc7aa233ccc3344c3d8d5c056a1590e7",
}
RULES_CHANNEL = {0: "POS", 1: "Web", 2: ""}  # model channel index (pos, web, unknown) -> rules input; "" = not provided
SCORE_BATCH_ROWS = 256  # x 32 coalitions = 8,192 sequences per forward call, the source study's scoring batch


def frozen_configuration() -> dict[str, Any]:
    return {
        "experiment_id": EXPERIMENT_ID,
        "source_experiment": SOURCE_EXPERIMENT,
        "served_seed": SERVED_SEED,
        "e5": {"alerts_per": 1000, "thresholds": "selection-freeze.json served.review_threshold_probability and block_threshold_probability"},
        "e7": {"months": ["2020-06", "2020-07", "2020-08", "2020-09", "2020-10", "2020-11", "2020-12"],
               "min_fraud_for_supported": 30, "bootstrap_resamples": 500, "bootstrap_seed": 20261213},
        "e4": {"rules_commit": RULES_COMMIT, "rules_blobs": RULES_BLOBS,
               "rules_input": {"currency": "USD", "type": "Purchase", "channel": {"pos": "POS", "web": "Web", "unknown": None},
                               "timestamp": "Sparkov clock time as ISO 8601 UTC (same assumption as the source study)"},
               "historical_thresholds": {"review": 60, "block": 85},
               "validation_threshold_rule": "max validation F1 over distinct rules scores; ties -> higher precision, then higher threshold",
               "bootstrap_resamples": 500, "bootstrap_seed": 20261213},
        "e2": {"players": list(PLAYERS), "space": "log-odds (primary); calibrated probability (secondary)",
               "order": "signed exact Shapley value, descending; ties -> player order above",
               "random_baselines": ["exact expectation over all 120 player orders", "one uniformly random order per row"],
               "random_seed": 20261213, "subsets": ["all", "fraud", "flagged_review_or_block"],
               "bootstrap_resamples": 1000, "bootstrap_seed": 20261213,
               "parity_tolerance_logit": 1e-4},
    }


def check_configuration(config_path: Path) -> None:
    on_disk = json.loads(config_path.read_text(encoding="utf-8"))
    if on_disk != frozen_configuration():
        raise SystemExit(f"{config_path} does not equal frozen_configuration(); refusing to run.")


# ---------------------------------------------------------------------------
# Pure helpers (unit-tested in ml/tests/test_sparkov_fyp_evaluation.py)
# ---------------------------------------------------------------------------


def confusion_at(labels: np.ndarray, scores: np.ndarray, threshold: float) -> dict[str, int]:
    flagged = scores >= threshold
    y = labels.astype(bool)
    return {"tp": int((flagged & y).sum()), "fp": int((flagged & ~y).sum()),
            "fn": int((~flagged & y).sum()), "tn": int((~flagged & ~y).sum())}


def operating_point(counts: dict[str, int], per: int = 1000) -> dict[str, float | int | None]:
    tp, fp, fn, tn = counts["tp"], counts["fp"], counts["fn"], counts["tn"]
    rows = tp + fp + fn + tn
    alerts = tp + fp
    return {
        **counts,
        "rows": rows,
        "alerts": alerts,
        "prevalence": (tp + fn) / rows,
        "precision": tp / alerts if alerts else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "false_positive_rate": fp / (fp + tn) if fp + tn else None,
        f"alerts_per_{per}": alerts / rows * per,
        f"false_alerts_per_{per}": fp / rows * per,
    }


def shapley_from_coalitions(values: np.ndarray) -> np.ndarray:
    """Exact Shapley values [N, n] from coalition values [N, 2**n] (bit i set = player i present)."""
    count = values.shape[1]
    n = int(round(math.log2(count)))
    if 1 << n != count:
        raise ValueError("coalition axis must have 2**n entries")
    out = np.zeros((values.shape[0], n), dtype=np.float64)
    for player in range(n):
        for bits in range(count):
            if bits & (1 << player):
                continue
            size = bin(bits).count("1")
            weight = math.factorial(size) * math.factorial(n - size - 1) / math.factorial(n)
            out[:, player] += weight * (values[:, bits | (1 << player)] - values[:, bits])
    return out


def curve_areas(values: np.ndarray, orders: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Deletion and insertion areas for per-row player orders.

    ``values`` [N, 2**n] coalition values; ``orders`` [N, n] player indices, most important first.
    Deletion removes players from the full coalition in that order; insertion adds them to the
    empty coalition. Each area is the trapezoidal mean over the n + 1 points (k = 0..n).
    """
    rows, n = orders.shape
    full = (1 << n) - 1
    index = np.arange(rows)
    deletion = np.empty((rows, n + 1))
    insertion = np.empty((rows, n + 1))
    removed = np.zeros(rows, dtype=np.int64)
    added = np.zeros(rows, dtype=np.int64)
    deletion[:, 0] = values[index, full]
    insertion[:, 0] = values[index, 0]
    for k in range(n):
        bit = np.left_shift(1, orders[:, k])
        removed |= bit
        added |= bit
        deletion[:, k + 1] = values[index, full & ~removed]
        insertion[:, k + 1] = values[index, added]
    trapezoid = lambda curve: (curve[:, :-1] + curve[:, 1:]).sum(axis=1) / (2 * n)
    return trapezoid(deletion), trapezoid(insertion)


def importance_orders(shapley: np.ndarray) -> np.ndarray:
    """Players by signed Shapley value, descending; ties keep the fixed player order (stable sort)."""
    return np.argsort(-shapley, axis=1, kind="stable")


def expected_random_areas(values: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    permutations = np.array(list(itertools.permutations(range(n))), dtype=np.int64)
    deletion = np.zeros(values.shape[0])
    insertion = np.zeros(values.shape[0])
    for permutation in permutations:
        d, i = curve_areas(values, np.broadcast_to(permutation, (values.shape[0], n)).copy())
        deletion += d
        insertion += i
    return deletion / len(permutations), insertion / len(permutations)


def cluster_bootstrap_mean(values: np.ndarray, clusters: np.ndarray, resamples: int, seed: int) -> dict[str, Any]:
    """Percentile 95% interval of a row mean, resampling whole clusters (accounts) with replacement."""
    unique, inverse = np.unique(clusters, return_inverse=True)
    sums = np.bincount(inverse, weights=values, minlength=unique.size)
    counts = np.bincount(inverse, minlength=unique.size).astype(np.float64)
    rng = np.random.default_rng(seed)
    means = np.empty(resamples)
    for r in range(resamples):
        weights = np.bincount(rng.integers(0, unique.size, unique.size), minlength=unique.size)
        means[r] = (weights @ sums) / (weights @ counts)
    low, high = np.percentile(means, [2.5, 97.5])
    return {"mean": float(values.mean()), "percentile_95_interval": [float(low), float(high)],
            "interval_includes_zero": bool(low <= 0 <= high), "resamples": resamples, "seed": seed, "clusters": int(unique.size)}


def cluster_bootstrap_ap(labels: np.ndarray, scores: np.ndarray, clusters: np.ndarray, resamples: int, seed: int) -> dict[str, Any]:
    unique, inverse = np.unique(clusters, return_inverse=True)
    order = np.argsort(inverse, kind="stable")
    starts = np.r_[0, np.cumsum(np.bincount(inverse, minlength=unique.size))]
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(resamples):
        picked = rng.integers(0, unique.size, unique.size)
        rows = np.concatenate([order[starts[c]:starts[c + 1]] for c in picked])
        y = labels[rows]
        if y.min() == y.max():
            continue
        values.append(average_precision_score(y, scores[rows]))
    array = np.asarray(values)
    return {"resamples_used": int(array.size), "percentile_95_interval": [float(np.percentile(array, 2.5)), float(np.percentile(array, 97.5))]}


# ---------------------------------------------------------------------------
# Model and data access
# ---------------------------------------------------------------------------


def load_served_model(artifact_dir: Path) -> AccountTransformer:
    model = AccountTransformer(TransformerConfig())
    state = torch.load(artifact_dir / f"transformer-seed-{SERVED_SEED}.pt", map_location="cpu", weights_only=True)
    model.load_state_dict(state)
    model.eval()
    return model


def coalition_logits(model: AccountTransformer, data: SparkovData, rows: np.ndarray, reference: np.ndarray) -> np.ndarray:
    """Logits for all 32 coalitions of the five players, masked exactly as the serving explanation does."""
    n = len(PLAYERS)
    groups = [FEATURE_GROUPS[name] for name in PLAYERS[:4]]
    out = np.empty((rows.size, 1 << n), dtype=np.float64)
    with torch.no_grad():
        for start in range(0, rows.size, SCORE_BATCH_ROWS):
            chunk = rows[start:start + SCORE_BATCH_ROWS]
            features, mask = gather_batch(data.table, chunk, with_history=True)
            stacked_f = np.repeat(features[:, None], 1 << n, axis=1)  # [B, 32, L, F]
            stacked_m = np.repeat(mask[:, None], 1 << n, axis=1)
            for bits in range(1 << n):
                for player, indices in enumerate(groups):
                    if not bits & (1 << player):
                        stacked_f[:, bits, -1, list(indices)] = reference[list(indices)]
                if not bits & (1 << 4):  # history absent: no earlier tokens
                    stacked_f[:, bits, :-1, :] = 0.0
                    stacked_m[:, bits, :-1] = False
            b = chunk.size
            logits = model(torch.from_numpy(stacked_f.reshape(b * (1 << n), *features.shape[1:])),
                           torch.from_numpy(stacked_m.reshape(b * (1 << n), mask.shape[1])))
            out[start:start + b] = logits.double().numpy().reshape(b, 1 << n)
    return out


def _git(*args: str) -> bytes:
    return subprocess.run(["git", *args], check=True, capture_output=True).stdout


def recover_rules(target: Path) -> dict[str, str]:
    """Writes the retired rules files from RULES_COMMIT byte-exact and checks their Git blob ids."""
    recovered = {}
    for path, blob in RULES_BLOBS.items():
        found = _git("rev-parse", f"{RULES_COMMIT}:{path}").decode().strip()
        if found != blob:
            raise SystemExit(f"{path} at {RULES_COMMIT} is blob {found}, expected {blob}")
        content = _git("cat-file", "blob", blob)
        destination = target / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(content)
        recovered[path] = hashlib.sha256(content).hexdigest()
    return recovered


def run_rules(rows_csv: Path, scores_csv: Path, recovered_root: Path) -> None:
    env = {**os.environ, "LAYERNET_RULES_ROOT": str(recovered_root), "LAYERNET_RULES_INPUT": str(rows_csv), "LAYERNET_RULES_OUTPUT": str(scores_csv)}
    command = ["npx", "vitest", "run", "--config", "vitest.ml-eval.config.mts", "scripts/ml/rules-baseline.eval.ts"]
    subprocess.run(command, check=True, env=env, shell=sys.platform == "win32")


def iso_utc(seconds: np.ndarray) -> np.ndarray:
    return np.datetime_as_string(seconds.astype("datetime64[s]"), unit="s").astype(object) + "Z"


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def run(data_dir: Path, source_dir: Path, output_dir: Path, *, prereg_path: Path, config_path: Path) -> dict[str, Any]:
    check_configuration(config_path)
    config = frozen_configuration()
    if output_dir.exists() and any(output_dir.iterdir()):
        raise SystemExit(f"{output_dir} is not empty; refusing to overwrite a run.")
    output_dir.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    torch.use_deterministic_algorithms(True)
    events: list[dict[str, str]] = []

    def event(name: str) -> None:
        events.append({"at": _now(), "event": name})
        print(f"[{events[-1]['at']}] {name}", flush=True)

    source_manifest_path = source_dir / "manifest.json"
    source_manifest = json.loads(source_manifest_path.read_text(encoding="utf-8"))
    freeze = json.loads((source_dir / "selection-freeze.json").read_text(encoding="utf-8"))
    served = freeze["served"]
    calibration = served["calibration_platt_on_validation"]
    review, block = served["review_threshold_probability"], served["block_threshold_probability"]
    stored = np.load(source_dir / "test-scores.npz")
    stored_labels = np.load(source_dir / "test-labels.npz")
    manifest: dict[str, Any] = {
        "experiment_id": EXPERIMENT_ID,
        "status": "RUNNING",
        "started_at": _now(),
        "preregistration": {"path": prereg_path.as_posix(), "sha256": sha256_file(prereg_path)},
        "configuration": {"path": config_path.as_posix(), "sha256": sha256_file(config_path), "values": config},
        "source_sha256": {p.name: sha256_file(p) for p in [Path(__file__), Path(__file__).with_name("sparkov_experiment.py"),
                                                           Path(__file__).with_name("account_sequence.py"), Path(__file__).with_name("sparkov_data.py"),
                                                           Path("scripts/ml/rules-baseline.eval.ts"), Path("vitest.ml-eval.config.mts")]},
        "source_experiment": {"id": SOURCE_EXPERIMENT, "manifest_sha256": sha256_file(source_manifest_path),
                              "selection_freeze_sha256": sha256_file(source_dir / "selection-freeze.json"),
                              "test_scores_sha256": sha256_file(source_dir / "test-scores.npz"),
                              "served_weights_sha256": sha256_file(source_dir / f"transformer-seed-{SERVED_SEED}.pt")},
        "environment": {"python": sys.version.split()[0], "platform": platform.platform(), "processor": platform.processor(),
                        "torch": torch.__version__, "numpy": np.__version__, "cpu_count": os.cpu_count(), "torch_threads": 4},
        "git_head": _git("rev-parse", "HEAD").decode().strip(),
    }

    data = load_sparkov(data_dir)
    event("data loaded")
    if data.intake["files"] != source_manifest["dataset"]["files"]:
        raise SystemExit("Sparkov files differ from the source experiment's intake record.")
    test_rows, validation_rows = data.rows("test"), data.rows("validation")
    labels = data.labels[test_rows].astype(np.int64)
    accounts = data.table.account_codes[test_rows]
    if not (np.array_equal(labels, stored_labels["labels"]) and np.array_equal(accounts, stored_labels["accounts"])):
        raise SystemExit("Reloaded test labels/accounts do not equal the source experiment's test-labels.npz.")
    logits = stored[SERVED_SCORE_KEY]
    probability = apply_platt(calibration, logits)
    event("source scores verified against reloaded data")

    # --- E4 rules scores (validation + test) from the recovered TypeScript --------------------------
    recovered_root = output_dir / "recovered-rules"
    recovered = recover_rules(recovered_root)
    both = np.concatenate([validation_rows, test_rows])
    rows_csv, scores_csv = output_dir / "rules-input.csv", output_dir / "rules-scores.csv"
    times = iso_utc(data.table.seconds[both])
    with rows_csv.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("row,amount,channel,timestamp\n")
        for row, amount, channel, stamp in zip(both, data.table.amount[both], data.table.channel_code[both], times):
            handle.write(f"{row},{repr(float(amount))},{RULES_CHANNEL[int(channel)]},{stamp}\n")
    event("rules input written")
    run_rules(rows_csv, scores_csv, recovered_root)
    rules_table = np.loadtxt(scores_csv, delimiter=",", skiprows=1, dtype=np.int64)
    if not np.array_equal(rules_table[:, 0], both):
        raise SystemExit("Rules output rows do not match the input order.")
    rules_score = rules_table[:, 1].astype(np.float64)
    rules_validation, rules_test = rules_score[: validation_rows.size], rules_score[validation_rows.size:]
    event("rules baseline scored by the recovered TypeScript")

    # Validation-only selection, frozen before any E4 test metric is computed.
    validation_labels = data.labels[validation_rows].astype(np.int64)
    rules_freeze = {
        "frozen_at": _now(),
        "rules_validation_max_f1_threshold": select_f1_threshold(validation_labels, rules_validation),
        "rules_historical_thresholds": config["e4"]["historical_thresholds"],
        "rules_validation_average_precision": float(average_precision_score(validation_labels, rules_validation)),
    }
    (output_dir / "selection-freeze.json").write_text(json.dumps(rules_freeze, indent=2), encoding="utf-8")
    event("E4 validation threshold frozen")

    # Validation scores of the served model (for E5's validation operating point and a consistency check).
    model = load_served_model(source_dir)
    with torch.no_grad():
        validation_logits = np.concatenate([
            model(*map(torch.from_numpy, gather_batch(data.table, validation_rows[s:s + 8192], with_history=True))).double().numpy()
            for s in range(0, validation_rows.size, 8192)])
    validation_probability = apply_platt(calibration, validation_logits)

    # --- E5 ---------------------------------------------------------------------------------------
    e5 = {"test": {}, "validation": {}}
    for name, threshold in (("review", review), ("block", block)):
        e5["test"][name] = {"threshold_probability": threshold, **operating_point(confusion_at(labels, probability, threshold))}
        e5["validation"][name] = {"threshold_probability": threshold,
                                  **operating_point(confusion_at(validation_labels, validation_probability, threshold))}
    recorded = source_manifest["served_model"]
    e5["test_matches_source_manifest"] = _matches_source(e5["test"], recorded)
    if not e5["test_matches_source_manifest"]["all_equal"]:
        raise SystemExit("Recomputed test confusion counts differ from the source manifest.")
    e5["validation_average_precision_recomputed"] = float(average_precision_score(validation_labels, validation_logits))
    event("E5 done")

    # --- E7 ---------------------------------------------------------------------------------------
    e7cfg = config["e7"]
    months = np.datetime_as_string(data.table.seconds[test_rows].astype("datetime64[s]").astype("datetime64[M]"), unit="M")
    e7 = []
    for month in e7cfg["months"]:
        mask = months == month
        rows = int(mask.sum())
        fraud = int(labels[mask].sum())
        entry: dict[str, Any] = {"month": month, "rows": rows, "fraud": fraud, "prevalence": fraud / rows if rows else None,
                                 "first_event": None, "last_event": None}
        if rows:
            seconds = data.table.seconds[test_rows][mask]
            entry["first_event"], entry["last_event"] = str(iso_utc(seconds.min(keepdims=True))[0]), str(iso_utc(seconds.max(keepdims=True))[0])
        entry["supported"] = fraud >= e7cfg["min_fraud_for_supported"]
        if fraud and fraud < rows:
            entry["average_precision"] = float(average_precision_score(labels[mask], logits[mask]))
            entry["lift_over_prevalence"] = entry["average_precision"] / entry["prevalence"]
            entry["account_bootstrap"] = cluster_bootstrap_ap(labels[mask], logits[mask], accounts[mask], e7cfg["bootstrap_resamples"], e7cfg["bootstrap_seed"])
            entry["review"] = operating_point(confusion_at(labels[mask], probability[mask], review))
        e7.append(entry)
    unassigned = int((~np.isin(months, e7cfg["months"])).sum())
    event("E7 done")

    # --- E4 test metrics ----------------------------------------------------------------------------
    e4cfg = config["e4"]
    e4: dict[str, Any] = {"recovered_files_sha256": recovered, "rules_commit": RULES_COMMIT, "freeze": rules_freeze}
    e4["test_average_precision"] = {"rules": float(average_precision_score(labels, rules_test)),
                                    "transformer_served": float(average_precision_score(labels, logits))}
    e4["test_score_distribution"] = {str(k): int(v) for k, v in zip(*np.unique(rules_test.astype(np.int64), return_counts=True))}
    e4["test_operating_points"] = {
        "rules_historical_review_60": operating_point(confusion_at(labels, rules_test, e4cfg["historical_thresholds"]["review"])),
        "rules_historical_block_85": operating_point(confusion_at(labels, rules_test, e4cfg["historical_thresholds"]["block"])),
        "rules_validation_max_f1": operating_point(confusion_at(labels, rules_test, rules_freeze["rules_validation_max_f1_threshold"])),
        "transformer_review": e5["test"]["review"],
    }
    e4["bootstrap"] = account_bootstrap(labels, accounts, {"transformer_served": [logits], "rules": [rules_test]},
                                        [("transformer_served", "rules")], e4cfg["bootstrap_resamples"], e4cfg["bootstrap_seed"])
    event("E4 done")

    # --- E2 -----------------------------------------------------------------------------------------
    e2cfg = config["e2"]
    reference = np.asarray(json.loads(Path("models/account-transformer/sparkov-account-transformer-v1/model.json").read_text(encoding="utf-8"))["referenceToken"])
    values = coalition_logits(model, data, test_rows, reference)
    parity = float(np.abs(values[:, -1] - logits).max())
    if parity > e2cfg["parity_tolerance_logit"]:
        raise SystemExit(f"Full-coalition logits differ from stored test scores by {parity}")
    np.savez_compressed(output_dir / "e2-coalition-logits.npz", logits=values.astype(np.float32))
    event("E2 coalitions scored")
    shapley = shapley_from_coalitions(values)
    efficiency = float(np.abs(shapley.sum(axis=1) - (values[:, -1] - values[:, 0])).max())
    orders = importance_orders(shapley)
    rng = np.random.default_rng(e2cfg["random_seed"])
    random_orders = np.argsort(rng.random((values.shape[0], len(PLAYERS))), axis=1)
    flagged = probability >= review
    subsets = {"all": np.ones(labels.size, dtype=bool), "fraud": labels == 1, "flagged_review_or_block": flagged}
    e2: dict[str, Any] = {"parity_max_abs_logit": parity, "efficiency_max_abs": efficiency,
                          "mean_abs_shapley": dict(zip(PLAYERS, np.abs(shapley).mean(axis=0).tolist())),
                          "top_player_share": {p: float((orders[:, 0] == i).mean()) for i, p in enumerate(PLAYERS)}}
    for space, transform in (("logit", lambda v: v), ("probability", lambda v: apply_platt(calibration, v))):
        space_values = transform(values)
        shap_del, shap_ins = curve_areas(space_values, orders)
        exp_del, exp_ins = expected_random_areas(space_values, len(PLAYERS))
        rnd_del, rnd_ins = curve_areas(space_values, random_orders)
        results = {}
        for name, mask in subsets.items():
            gain_del = exp_del[mask] - shap_del[mask]  # > 0: removing the top-ranked players lowers the score faster than chance
            gain_ins = shap_ins[mask] - exp_ins[mask]  # > 0: adding them raises it faster than chance
            results[name] = {
                "rows": int(mask.sum()),
                "deletion_area": {"shapley": float(shap_del[mask].mean()), "random_expected": float(exp_del[mask].mean()),
                                  "random_seeded": float(rnd_del[mask].mean())},
                "insertion_area": {"shapley": float(shap_ins[mask].mean()), "random_expected": float(exp_ins[mask].mean()),
                                   "random_seeded": float(rnd_ins[mask].mean())},
                "deletion_gain_vs_expected": cluster_bootstrap_mean(gain_del, accounts[mask], e2cfg["bootstrap_resamples"], e2cfg["bootstrap_seed"]),
                "insertion_gain_vs_expected": cluster_bootstrap_mean(gain_ins, accounts[mask], e2cfg["bootstrap_resamples"], e2cfg["bootstrap_seed"]),
                "share_rows_deletion_beats_expected": float((gain_del > 0).mean()),
                "share_rows_insertion_beats_expected": float((gain_ins > 0).mean()),
                "share_rows_deletion_beats_seeded_random": float((rnd_del[mask] - shap_del[mask] > 0).mean()),
                "share_rows_insertion_beats_seeded_random": float((shap_ins[mask] - rnd_ins[mask] > 0).mean()),
            }
        e2[space] = results
    event("E2 done")

    manifest.update({
        "status": "COMPLETE", "completed_at": _now(), "events": events,
        "results": {"e5": e5, "e7": {"months": e7, "test_rows_outside_listed_months": unassigned}, "e4": e4, "e2": e2},
        "artifact_sha256": {p.name: sha256_file(p) for p in sorted(output_dir.iterdir()) if p.is_file()},
    })
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def _matches_source(test: dict[str, Any], recorded: dict[str, Any]) -> dict[str, Any]:
    """Recomputed test confusion counts against the source manifest's ``test_at_review`` / ``test_at_block``."""
    names = {"tp": "true_positives", "fp": "false_positives", "fn": "false_negatives", "tn": "true_negatives"}
    out: dict[str, Any] = {}
    for point in ("review", "block"):
        source = recorded[f"test_at_{point}"]
        out[point] = {key: {"recomputed": test[point][key], "source": source[names[key]]} for key in names}
    out["all_equal"] = all(v["recomputed"] == v["source"] for point in ("review", "block") for v in out[point].values())
    return out


def main_from_cli(args: Any) -> None:
    manifest = run(Path(args.data_dir), Path(args.source_dir), Path(args.output_dir),
                   prereg_path=Path(args.preregistration), config_path=Path(args.config))
    print(json.dumps({"status": manifest["status"], "output": args.output_dir}))

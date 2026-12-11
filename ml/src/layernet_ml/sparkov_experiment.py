"""Preregistered Sparkov account-history experiment and serving export.

Arms (see ml/reports/sparkov-account-transformer-prereg-v1.md):
  * ``transformer``          account-history Transformer (primary candidate), 3 seeds
  * ``transformer_no_history`` same architecture, history masked out (ablation), 3 seeds
  * ``xgboost_history``      gradient boosting on hand-crafted history aggregates, 3 seeds
  * ``logistic_current``     logistic regression on the current transaction only, 1 run

Every selection (epoch, tree count, threshold, calibration, served seed) uses
validation labels only. Test labels are read once, after
``selection-freeze.json`` is written, and nothing is refit afterwards.
"""
from __future__ import annotations

import json
import math
import os
import platform
import sys
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import numpy as np
import torch
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score

from .account_sequence import (
    FEATURE_COUNT,
    FEATURE_GROUPS,
    FEATURE_NAMES,
    FEATURE_SCHEMA_VERSION,
    MAX_HISTORY,
    AccountTable,
    SequenceEvent,
    encode_sequence,
    gather_batch,
    history_aggregates,
)
from .account_transformer import (
    AccountTransformer,
    ServingPolicy,
    TransformerConfig,
    build_serving_bundle,
    bundle_weight_arrays,
    numpy_forward,
    parameter_count,
)
from .evaluation import evaluate_scores
from .sparkov_data import SparkovData, load_sparkov, sha256_file

EXPERIMENT_ID = "sparkov-account-transformer-v1"
SEEDS = (42, 123, 2026)
EPOCHS = 4
BATCH_SIZE = 1024
LEARNING_RATE = 1e-3
WEIGHT_DECAY = 1e-4
SCORE_BATCH = 8192
BLOCK_PRECISION_TARGET = 0.90
BOOTSTRAP_RESAMPLES = 500
BOOTSTRAP_SEED = 20261209


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _log(message: str) -> None:
    print(f"[{_now()}] {message}", flush=True)


# ---------------------------------------------------------------------------
# Threshold, calibration and reporting helpers
# ---------------------------------------------------------------------------


def select_f1_threshold(labels: np.ndarray, scores: np.ndarray) -> float:
    """Max validation F1 over distinct score cut points; ties prefer higher precision, then higher threshold."""
    order = np.argsort(-scores, kind="mergesort")
    s, y = scores[order], labels[order].astype(np.int64)
    distinct = np.r_[np.flatnonzero(np.diff(s) != 0), s.size - 1]
    tp = np.cumsum(y)[distinct]
    fp = (distinct + 1) - tp
    positives = int(y.sum())
    precision = tp / np.maximum(tp + fp, 1)
    recall = tp / max(positives, 1)
    f1 = np.where(precision + recall > 0, 2 * precision * recall / np.maximum(precision + recall, 1e-300), 0.0)
    thresholds = s[distinct]
    best = np.lexsort((thresholds, precision, f1))[-1]
    return float(thresholds[best])


def select_precision_threshold(labels: np.ndarray, scores: np.ndarray, target: float) -> float | None:
    """Lowest cut point whose validation precision reaches ``target`` (with at least one true positive)."""
    order = np.argsort(-scores, kind="mergesort")
    s, y = scores[order], labels[order].astype(np.int64)
    distinct = np.r_[np.flatnonzero(np.diff(s) != 0), s.size - 1]
    tp = np.cumsum(y)[distinct]
    precision = tp / (distinct + 1)
    ok = np.flatnonzero((precision >= target) & (tp > 0))
    if ok.size == 0:
        return None
    return float(s[distinct][ok.max()])


def fit_platt(labels: np.ndarray, logits: np.ndarray) -> dict[str, float]:
    model = LogisticRegression(C=1e6, solver="lbfgs", max_iter=1000)
    model.fit(logits.reshape(-1, 1), labels)
    return {"a": float(model.coef_[0, 0]), "b": float(model.intercept_[0])}


def apply_platt(calibration: dict[str, float], logits: np.ndarray) -> np.ndarray:
    z = calibration["a"] * logits + calibration["b"]
    return 1.0 / (1.0 + np.exp(-z))


def calibration_report(labels: np.ndarray, probabilities: np.ndarray, bins: int = 10) -> dict[str, Any]:
    labels = labels.astype(np.float64)
    p = np.clip(probabilities, 1e-12, 1 - 1e-12)
    brier = float(np.mean((p - labels) ** 2))
    log_loss = float(-np.mean(labels * np.log(p) + (1 - labels) * np.log(1 - p)))
    order = np.argsort(p, kind="mergesort")
    table = []
    ece = 0.0
    for chunk in np.array_split(order, bins):  # equal-mass bins
        if chunk.size == 0:
            continue
        mean_p, observed = float(p[chunk].mean()), float(labels[chunk].mean())
        ece += chunk.size / p.size * abs(mean_p - observed)
        table.append({"rows": int(chunk.size), "mean_predicted": mean_p, "observed_rate": observed,
                      "min_predicted": float(p[chunk].min()), "max_predicted": float(p[chunk].max())})
    top = np.argsort(-p, kind="mergesort")[: max(1, int(0.001 * p.size))]
    return {
        "brier": brier,
        "log_loss": log_loss,
        "expected_calibration_error_equal_mass_10": float(ece),
        "reliability_equal_mass_10": table,
        "top_0_1_percent": {"rows": int(top.size), "mean_predicted": float(p[top].mean()), "observed_rate": float(labels[top].mean())},
        "prevalence": float(labels.mean()),
        "mean_predicted": float(p.mean()),
    }


def account_bootstrap(
    labels: np.ndarray,
    accounts: np.ndarray,
    score_sets: dict[str, list[np.ndarray]],
    comparisons: list[tuple[str, str]],
    resamples: int,
    seed: int,
) -> dict[str, Any]:
    """Account-cluster bootstrap of seed-averaged AP differences (resamples whole cards, with replacement)."""
    rng = np.random.default_rng(seed)
    unique, inverse = np.unique(accounts, return_inverse=True)
    members = [np.flatnonzero(inverse == index) for index in range(unique.size)]
    results: dict[str, list[float]] = {f"{a} - {b}": [] for a, b in comparisons}
    for _ in range(resamples):
        picked = rng.integers(0, unique.size, unique.size)
        rows = np.concatenate([members[index] for index in picked])
        y = labels[rows]
        if y.min() == y.max():
            continue
        mean_ap = {name: float(np.mean([average_precision_score(y, s[rows]) for s in sets])) for name, sets in score_sets.items()}
        for a, b in comparisons:
            results[f"{a} - {b}"].append(mean_ap[a] - mean_ap[b])
    summary = {}
    for key, values in results.items():
        array = np.asarray(values)
        summary[key] = {
            "resamples_used": int(array.size),
            "mean": float(array.mean()),
            "percentile_95_interval": [float(np.percentile(array, 2.5)), float(np.percentile(array, 97.5))],
            "interval_includes_zero": bool(np.percentile(array, 2.5) <= 0 <= np.percentile(array, 97.5)),
        }
    return {"method": "account-cluster bootstrap, seed-averaged average precision", "resamples": resamples, "seed": seed, "comparisons": summary}


def seed_interval(differences: list[float]) -> dict[str, Any]:
    """Descriptive Student-t 95% interval over seeds (df = n - 1); not a significance test."""
    from scipy import stats

    array = np.asarray(differences, dtype=np.float64)
    mean, sd = float(array.mean()), float(array.std(ddof=1))
    half = float(stats.t.ppf(0.975, array.size - 1) * sd / math.sqrt(array.size))
    return {"per_seed": array.tolist(), "mean": mean, "sample_sd": sd, "t_interval_95": [mean - half, mean + half],
            "interval_includes_zero": mean - half <= 0 <= mean + half}


# ---------------------------------------------------------------------------
# Transformer training and scoring
# ---------------------------------------------------------------------------


def score_transformer(model: AccountTransformer, table: AccountTable, rows: np.ndarray, *, with_history: bool) -> np.ndarray:
    model.eval()
    out = np.empty(rows.size, dtype=np.float64)
    with torch.no_grad():
        for start in range(0, rows.size, SCORE_BATCH):
            chunk = rows[start:start + SCORE_BATCH]
            features, mask = gather_batch(table, chunk, with_history=with_history)
            out[start:start + chunk.size] = model(torch.from_numpy(features), torch.from_numpy(mask)).double().numpy()
    return out


def train_transformer(data: SparkovData, seed: int, *, with_history: bool) -> tuple[AccountTransformer, dict[str, Any]]:
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    train_rows, validation_rows = data.rows("train"), data.rows("validation")
    labels = data.labels
    positives = int(labels[train_rows].sum())
    pos_weight = (train_rows.size - positives) / positives
    model = AccountTransformer(TransformerConfig())
    optimiser = torch.optim.AdamW(model.parameters(), lr=LEARNING_RATE, weight_decay=WEIGHT_DECAY)
    loss_fn = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(pos_weight, dtype=torch.float32))
    history: list[dict[str, Any]] = []
    best_state, best_ap, best_epoch = None, -1.0, -1
    for epoch in range(1, EPOCHS + 1):
        model.train()
        started = time.perf_counter()
        order = rng.permutation(train_rows)
        total, seen = 0.0, 0
        for start in range(0, order.size, BATCH_SIZE):
            chunk = order[start:start + BATCH_SIZE]
            features, mask = gather_batch(data.table, chunk, with_history=with_history)
            target = torch.from_numpy(labels[chunk].astype(np.float32))
            optimiser.zero_grad(set_to_none=True)
            loss = loss_fn(model(torch.from_numpy(features), torch.from_numpy(mask)), target)
            loss.backward()
            optimiser.step()
            total += float(loss) * chunk.size
            seen += chunk.size
        validation_scores = score_transformer(model, data.table, validation_rows, with_history=with_history)
        validation_ap = float(average_precision_score(labels[validation_rows], validation_scores))
        history.append({"epoch": epoch, "train_weighted_loss": total / seen, "validation_average_precision": validation_ap,
                        "seconds": time.perf_counter() - started})
        _log(f"transformer history={with_history} seed={seed} epoch={epoch} loss={total / seen:.5f} val_AP={validation_ap:.5f}")
        if validation_ap > best_ap:
            best_ap, best_epoch = validation_ap, epoch
            best_state = {key: value.detach().clone() for key, value in model.state_dict().items()}
    assert best_state is not None
    model.load_state_dict(best_state)
    model.eval()
    return model, {"seed": seed, "with_history": with_history, "positive_class_weight": pos_weight,
                   "epochs": history, "selected_epoch": best_epoch, "selected_validation_average_precision": best_ap,
                   "parameters": parameter_count(model)}


# ---------------------------------------------------------------------------
# Baselines
# ---------------------------------------------------------------------------


def _aggregate_matrix(table: AccountTable, rows: np.ndarray) -> np.ndarray:
    parts = [history_aggregates(table, rows[start:start + 65536])[0] for start in range(0, rows.size, 65536)]
    return np.concatenate(parts, axis=0)


def train_xgboost(data: SparkovData, seed: int, matrices: dict[str, np.ndarray]) -> tuple[Any, dict[str, Any]]:
    import xgboost as xgb

    train_rows, validation_rows = data.rows("train"), data.rows("validation")
    y_train, y_validation = data.labels[train_rows], data.labels[validation_rows]
    model = xgb.XGBClassifier(
        n_estimators=600, learning_rate=0.05, max_depth=6, subsample=0.8, colsample_bytree=0.8,
        scale_pos_weight=(y_train.size - y_train.sum()) / y_train.sum(), eval_metric="aucpr",
        early_stopping_rounds=50, random_state=seed, n_jobs=4, tree_method="hist",
    )
    model.fit(matrices["train"], y_train, eval_set=[(matrices["validation"], y_validation)], verbose=False)
    return model, {"seed": seed, "best_iteration": int(model.best_iteration), "feature_names": list(history_aggregates(data.table, train_rows[:1])[1])}


def xgboost_margin(model: Any, matrix: np.ndarray) -> np.ndarray:
    return model.predict(matrix, output_margin=True, iteration_range=(0, model.best_iteration + 1)).astype(np.float64)


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def _metrics_for(labels_by_split: dict[str, np.ndarray], scores_by_split: dict[str, np.ndarray], threshold: float) -> dict[str, Any]:
    return {split: evaluate_scores(labels_by_split[split], scores, threshold) for split, scores in scores_by_split.items()}


def frozen_configuration() -> dict[str, Any]:
    """The design the code runs, as recorded in the preregistered configuration file."""
    return {
        "experiment_id": EXPERIMENT_ID,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_names": list(FEATURE_NAMES),
        "max_history": MAX_HISTORY,
        "validation_start_utc": "2020-04-01T00:00:00Z",
        "seeds": list(SEEDS),
        "transformer": {**asdict(TransformerConfig()), "epochs": EPOCHS, "batch_size": BATCH_SIZE, "learning_rate": LEARNING_RATE,
                        "weight_decay": WEIGHT_DECAY, "optimizer": "AdamW", "loss": "BCEWithLogits(pos_weight=train negatives/positives)",
                        "epoch_selection": "highest validation average precision"},
        "xgboost_history": {"n_estimators": 600, "learning_rate": 0.05, "max_depth": 6, "subsample": 0.8, "colsample_bytree": 0.8,
                            "scale_pos_weight": "train negatives/positives", "early_stopping_rounds": 50, "eval_metric": "aucpr",
                            "tree_method": "hist"},
        "logistic_current": {"class_weight": "balanced", "max_iter": 2000, "features": "first 9 current-transaction features"},
        "threshold_rule": "max validation F1; ties prefer higher precision, then higher threshold",
        "served_seed_rule": "highest validation average precision among transformer seeds",
        "calibration": "Platt scaling fit on validation logits of the served seed",
        "block_rule": {"precision_target": BLOCK_PRECISION_TARGET, "rule": "lowest validation threshold with precision >= target; never below review"},
        "bootstrap": {"unit": "account", "resamples": BOOTSTRAP_RESAMPLES, "seed": BOOTSTRAP_SEED},
    }


def check_configuration(config_path: Path) -> None:
    recorded = json.loads(config_path.read_text(encoding="utf-8"))
    if recorded != frozen_configuration():
        raise ValueError(f"{config_path} does not match the design in the code; refusing to run.")


def run_experiment(data_dir: Path, output_dir: Path, *, prereg_path: Path, config_path: Path, bundle_dir: Path) -> dict[str, Any]:
    check_configuration(config_path)
    if output_dir.exists() and any(output_dir.iterdir()):
        raise FileExistsError(f"{output_dir} is not empty; experiment outputs are never overwritten.")
    output_dir.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(4)
    torch.use_deterministic_algorithms(True)
    events: list[dict[str, str]] = []

    def event(name: str) -> None:
        events.append({"event": name, "at": _now()})
        _log(name)

    source_files = [Path(__file__).with_name(name) for name in ("account_sequence.py", "account_transformer.py", "sparkov_data.py", "sparkov_experiment.py", "evaluation.py")]
    manifest: dict[str, Any] = {
        "experiment_id": EXPERIMENT_ID,
        "status": "RUNNING",
        "started_at": _now(),
        "preregistration": {"path": str(prereg_path).replace("\\", "/"), "sha256": sha256_file(prereg_path)},
        "configuration": {"path": str(config_path).replace("\\", "/"), "sha256": sha256_file(config_path)},
        "source_sha256": {path.name: sha256_file(path) for path in source_files},
        "environment": {"python": sys.version.split()[0], "torch": torch.__version__, "numpy": np.__version__,
                        "platform": platform.platform(), "threads": torch.get_num_threads()},
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_names": list(FEATURE_NAMES),
        "max_history": MAX_HISTORY,
        "seeds": list(SEEDS),
        "training": {"epochs": EPOCHS, "batch_size": BATCH_SIZE, "learning_rate": LEARNING_RATE, "weight_decay": WEIGHT_DECAY,
                     "model": asdict(TransformerConfig())},
        "events": events,
    }
    event("preregistration and configuration hashed")
    data = load_sparkov(data_dir)
    manifest["dataset"] = data.intake
    event("dataset loaded and validated")

    labels = data.labels
    split_rows = {name: data.rows(name) for name in ("train", "validation", "test")}
    y = {name: labels[rows].astype(np.int64) for name, rows in split_rows.items()}

    # --- Train every arm; only validation scores are computed before the freeze.
    models: dict[str, list[Any]] = {"transformer": [], "transformer_no_history": [], "xgboost_history": []}
    training: dict[str, list[dict[str, Any]]] = {key: [] for key in models}
    validation_scores: dict[str, list[np.ndarray]] = {key: [] for key in models}
    for seed in SEEDS:
        for arm, with_history in (("transformer", True), ("transformer_no_history", False)):
            model, record = train_transformer(data, seed, with_history=with_history)
            models[arm].append(model)
            training[arm].append(record)
            validation_scores[arm].append(score_transformer(model, data.table, split_rows["validation"], with_history=with_history))
            torch.save(model.state_dict(), output_dir / f"{arm}-seed-{seed}.pt")
            event(f"{arm} seed {seed} trained")

    matrices = {name: _aggregate_matrix(data.table, rows) for name, rows in split_rows.items()}
    for seed in SEEDS:
        model, record = train_xgboost(data, seed, matrices)
        models["xgboost_history"].append(model)
        training["xgboost_history"].append(record)
        validation_scores["xgboost_history"].append(xgboost_margin(model, matrices["validation"]))
        model.save_model(str(output_dir / f"xgboost_history-seed-{seed}.json"))
        event(f"xgboost_history seed {seed} trained")

    current_columns = list(range(9))
    logistic = LogisticRegression(class_weight="balanced", max_iter=2000)
    logistic.fit(matrices["train"][:, current_columns], y["train"])
    logistic_validation = logistic.decision_function(matrices["validation"][:, current_columns]).astype(np.float64)
    training["logistic_current"] = [{"coefficients": logistic.coef_[0].tolist(), "intercept": float(logistic.intercept_[0])}]
    event("logistic_current trained")

    # --- Validation-only selection, then freeze.
    thresholds = {arm: [select_f1_threshold(y["validation"], s) for s in scores] for arm, scores in validation_scores.items()}
    thresholds["logistic_current"] = [select_f1_threshold(y["validation"], logistic_validation)]
    served_index = int(np.argmax([record["selected_validation_average_precision"] for record in training["transformer"]]))
    served_seed = SEEDS[served_index]
    served_validation_logits = validation_scores["transformer"][served_index]
    calibration = fit_platt(y["validation"], served_validation_logits)
    served_validation_probability = apply_platt(calibration, served_validation_logits)
    review_threshold = select_f1_threshold(y["validation"], served_validation_probability)
    block_threshold = select_precision_threshold(y["validation"], served_validation_probability, BLOCK_PRECISION_TARGET)
    if block_threshold is not None and block_threshold < review_threshold:
        block_threshold = review_threshold
    freeze = {
        "frozen_at": _now(),
        "thresholds_validation_f1": thresholds,
        "served": {"arm": "transformer", "seed": served_seed, "rule": "highest validation average precision among transformer seeds",
                   "calibration_platt_on_validation": calibration, "review_threshold_probability": review_threshold,
                   "block_threshold_probability": block_threshold, "block_rule": f"lowest validation threshold with precision >= {BLOCK_PRECISION_TARGET}"},
    }
    (output_dir / "selection-freeze.json").write_text(json.dumps(freeze, indent=2), encoding="utf-8")
    event("selection frozen")

    # --- Test opened once.
    test_scores: dict[str, list[np.ndarray]] = {
        "transformer": [score_transformer(m, data.table, split_rows["test"], with_history=True) for m in models["transformer"]],
        "transformer_no_history": [score_transformer(m, data.table, split_rows["test"], with_history=False) for m in models["transformer_no_history"]],
        "xgboost_history": [xgboost_margin(m, matrices["test"]) for m in models["xgboost_history"]],
        "logistic_current": [logistic.decision_function(matrices["test"][:, current_columns]).astype(np.float64)],
    }
    validation_scores["logistic_current"] = [logistic_validation]
    event("test partition scored")
    np.savez_compressed(output_dir / "test-scores.npz", **{f"{arm}_{i}": s for arm, sets in test_scores.items() for i, s in enumerate(sets)})
    np.savez_compressed(output_dir / "test-labels.npz", labels=y["test"], accounts=data.table.account_codes[split_rows["test"]])

    results: dict[str, Any] = {}
    for arm in test_scores:
        runs = []
        for index, threshold in enumerate(thresholds[arm]):
            runs.append({
                "seed": SEEDS[index] if arm != "logistic_current" else None,
                "validation": evaluate_scores(y["validation"], validation_scores[arm][index], threshold),
                "test": evaluate_scores(y["test"], test_scores[arm][index], threshold),
            })
        results[arm] = runs

    def ap_list(arm: str) -> list[float]:
        return [run["test"]["average_precision"] for run in results[arm]]

    comparisons = {
        "transformer - xgboost_history": seed_interval([a - b for a, b in zip(ap_list("transformer"), ap_list("xgboost_history"))]),
        "transformer - transformer_no_history": seed_interval([a - b for a, b in zip(ap_list("transformer"), ap_list("transformer_no_history"))]),
    }
    bootstrap = account_bootstrap(
        y["test"], data.table.account_codes[split_rows["test"]],
        {arm: test_scores[arm] for arm in ("transformer", "transformer_no_history", "xgboost_history")},
        [("transformer", "xgboost_history"), ("transformer", "transformer_no_history")],
        BOOTSTRAP_RESAMPLES, BOOTSTRAP_SEED,
    )
    event("comparisons computed")

    served_test_logits = test_scores["transformer"][served_index]
    served_test_probability = apply_platt(calibration, served_test_logits)
    served = {
        "seed": served_seed,
        "calibration": calibration,
        "calibration_validation": calibration_report(y["validation"], served_validation_probability),
        "calibration_test": calibration_report(y["test"], served_test_probability),
        "uncalibrated_sigmoid_test": calibration_report(y["test"], 1.0 / (1.0 + np.exp(-served_test_logits))),
        "review_threshold": review_threshold,
        "block_threshold": block_threshold,
        "test_at_review": evaluate_scores(y["test"], served_test_probability, review_threshold),
        "test_at_block": evaluate_scores(y["test"], served_test_probability, block_threshold) if block_threshold is not None else None,
        "validation_at_review": evaluate_scores(y["validation"], served_validation_probability, review_threshold),
        "validation_at_block": evaluate_scores(y["validation"], served_validation_probability, block_threshold) if block_threshold is not None else None,
    }

    # --- Serving export (weights of the served seed; no refit).
    model = models["transformer"][served_index]
    reference = _reference_token(data, split_rows["train"])
    bundle = build_serving_bundle(model, ServingPolicy(
        model_version=f"{EXPERIMENT_ID}+seed{served_seed}",
        calibration=calibration,
        review_threshold=review_threshold,
        block_threshold=block_threshold,
        reference_token=reference,
        eligibility={"currency": "USD", "types": ["Purchase"], "channels": {"POS": "pos", "Web": "web", "(not provided)": "unknown"},
                     "requires_account_reference": True, "max_history": MAX_HISTORY},
        evaluation_summary={
            "dataset": "Sparkov-simulated credit-card transactions (synthetic)",
            "test_rows": int(split_rows["test"].size), "test_fraud": int(y["test"].sum()),
            "test_average_precision": served["test_at_review"]["average_precision"],
            "test_roc_auc": served["test_at_review"]["roc_auc"],
            "test_precision_at_review": served["test_at_review"]["precision_at_threshold"],
            "test_recall_at_review": served["test_at_review"]["recall_at_threshold"],
            "test_ece_equal_mass_10": served["calibration_test"]["expected_calibration_error_equal_mass_10"],
        },
        limitations=_serving_limitations(),
    ))
    _verify_export(model, bundle, data, split_rows["test"])
    bundle_dir.mkdir(parents=True, exist_ok=True)
    bundle_path = bundle_dir / "model.json"
    bundle_path.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    fixtures = build_parity_fixtures(bundle)
    (bundle_dir / "parity-fixtures.json").write_text(json.dumps(fixtures, indent=1), encoding="utf-8")
    event("serving bundle exported and verified")

    manifest.update({
        "status": "COMPLETE",
        "completed_at": _now(),
        "training": {**manifest["training"], "runs": training},
        "selection_freeze_sha256": sha256_file(output_dir / "selection-freeze.json"),
        "results": results,
        "comparisons_seed_level": comparisons,
        "comparisons_bootstrap": bootstrap,
        "served_model": served,
        "serving_bundle": {"path": str(bundle_path).replace("\\", "/"), "weights_sha256": bundle["weightsSha256"],
                           "file_sha256": sha256_file(bundle_path), "model_version": bundle["modelVersion"]},
        "artifact_sha256": {path.name: sha256_file(path) for path in sorted(output_dir.iterdir()) if path.is_file()},
    })
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, default=float), encoding="utf-8")
    return manifest


def _reference_token(data: SparkovData, train_rows: np.ndarray) -> list[float]:
    """Attribution baseline: training medians of the current-token features (channel baseline = unknown)."""
    sample = train_rows[:: max(1, train_rows.size // 200_000)]
    features, _ = gather_batch(data.table, sample, with_history=False)
    current = features[:, -1, :].astype(np.float64)
    reference = np.median(current, axis=0)
    reference[[5, 6, 7]] = [0.0, 0.0, 1.0]
    reference[8], reference[9] = 0.0, 1.0
    return [float(v) for v in reference]


def _serving_limitations() -> list[str]:
    return [
        "Trained and evaluated only on the Sparkov simulator's synthetic card transactions; performance on real LayerNet workspaces is not measured.",
        "Scores USD Purchase transactions only; amounts in other currencies are never converted.",
        "Inputs used: amount, clock time, day of week, channel (POS / Web / not provided) and up to 32 earlier transactions of the same account. Location, device and merchant are not model inputs.",
        "The dataset's clock times carry no time zone; the application's UTC times are read on the same clock.",
        "The probability is Platt-calibrated on the synthetic validation period; it is not a calibrated fraud probability for real traffic.",
    ]


def _verify_export(model: AccountTransformer, bundle: dict[str, Any], data: SparkovData, rows: np.ndarray) -> None:
    sample = rows[:: max(1, rows.size // 2000)]
    features, mask = gather_batch(data.table, sample)
    torch_logits = score_transformer(model, data.table, sample, with_history=True)
    numpy_logits = numpy_forward(bundle_weight_arrays(bundle), TransformerConfig(**{**bundle["config"], "dropout": 0.0}),
                                 features.astype(np.float64), mask)
    difference = float(np.max(np.abs(torch_logits - numpy_logits)))
    if difference > 1e-4:
        raise AssertionError(f"numpy reference forward differs from torch by {difference}")


# ---------------------------------------------------------------------------
# Parity fixtures (constructed inputs, test-only; no dataset rows)
# ---------------------------------------------------------------------------


def _fixture_cases() -> list[dict[str, Any]]:
    """Hand-constructed transactions covering padding, full history, channels and ties. Not real data."""
    def iso(text: str) -> str:
        return text + ".000Z"

    base = [
        {"time": "2026-03-02T09:15:00", "amount": 42.5, "channel": "pos"},
        {"time": "2026-03-03T12:01:00", "amount": 12.0, "channel": "web"},
        {"time": "2026-03-05T19:45:00", "amount": 230.0, "channel": "unknown"},
    ]
    from datetime import timedelta

    start = datetime(2026, 2, 1, 7, 13)
    long_history = [{"time": (start + timedelta(hours=11 * i, minutes=7 * i)).strftime("%Y-%m-%dT%H:%M:%S"),
                     "amount": 5.0 + 17.3 * i, "channel": ("pos", "web", "unknown")[i % 3]} for i in range(40)]
    cases = [
        {"name": "no-history-web", "current": {"time": "2026-03-06T02:30:00", "amount": 999.99, "channel": "web"}, "history": []},
        {"name": "short-history-pos", "current": {"time": "2026-03-06T10:00:00", "amount": 35.0, "channel": "pos"}, "history": base},
        {"name": "short-history-night-burst", "current": {"time": "2026-03-05T20:05:00", "amount": 1200.0, "channel": "web"}, "history": base},
        {"name": "long-history-truncated", "current": {"time": "2026-02-28T23:59:00", "amount": 80.0, "channel": "unknown"}, "history": long_history},
        {"name": "zero-amount", "current": {"time": "2026-03-07T00:00:00", "amount": 0.0, "channel": "pos"}, "history": base[:1]},
    ]
    import copy

    cases = [copy.deepcopy(case) for case in cases]  # per case: history dicts are shared between cases above
    for case in cases:
        case["current"]["time"] = iso(case["current"]["time"])
        for item in case["history"]:
            item["time"] = iso(item["time"])
    return cases


def build_parity_fixtures(bundle: dict[str, Any]) -> dict[str, Any]:
    weights = bundle_weight_arrays(bundle)
    config = TransformerConfig(**{**bundle["config"], "dropout": 0.0})
    out = []
    for case in _fixture_cases():
        def event(item: dict[str, Any]) -> SequenceEvent:
            return SequenceEvent(datetime.fromisoformat(item["time"].replace(".000Z", "")), float(item["amount"]), item["channel"])
        features, mask = encode_sequence(event(case["current"]), [event(item) for item in case["history"]])
        logit = float(numpy_forward(weights, config, features[None], mask[None])[0])
        out.append({**case, "features": features.tolist(), "mask": mask.tolist(), "logit": logit,
                    "probability": float(apply_platt(bundle["calibration"], np.array([logit]))[0])})
    return {"format": "layernet.parity-fixtures.v1", "modelVersion": bundle["modelVersion"], "weightsSha256": bundle["weightsSha256"],
            "note": "Constructed test inputs only; expected values come from the Python reference implementation.", "cases": out}


def main_from_cli(args: Any) -> None:
    manifest = run_experiment(Path(args.data_dir), Path(args.output_dir), prereg_path=Path(args.preregistration),
                              config_path=Path(args.config), bundle_dir=Path(args.bundle_dir))
    print(json.dumps({"status": manifest["status"], "served": manifest["serving_bundle"]}, indent=2))


__all__ = ["run_experiment", "build_parity_fixtures", "select_f1_threshold", "select_precision_threshold", "fit_platt",
           "apply_platt", "calibration_report", "account_bootstrap", "seed_interval", "FEATURE_GROUPS", "FEATURE_COUNT"]

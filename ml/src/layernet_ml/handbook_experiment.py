"""R-17 / P-6: repeat of the account-history comparison on a dataset no experiment has used.

Plan: ``ml/reports/handbook-account-transformer-prereg-v1.md``. Models, features and training are those of
``sparkov_experiment`` without changes. Run from the repository root; a run that stopped before the
selection freeze can be continued with the same command.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import average_precision_score

from .account_sequence import MAX_HISTORY, gather_batch
from .account_transformer import AccountTransformer, TransformerConfig, bundle_weight_arrays, numpy_forward
from .evaluation import evaluate_scores
from .handbook_data import check_simulation, load_handbook, simulate
from .paysim_transformer_seeds import _git, _now, _write_json, runtime_metadata
from .sparkov_data import sha256_file
from .sparkov_experiment import (
    SEEDS, _aggregate_matrix, account_bootstrap, apply_platt, score_transformer, seed_interval, select_f1_threshold,
    train_transformer, train_xgboost, xgboost_margin,
)

EXPERIMENT_ID = "handbook-account-transformer-v1"
DATA_SEED = 20261223
BOOTSTRAP_SEED, BOOTSTRAP_RESAMPLES = 20261223, 500
PREREG = Path("ml/reports/handbook-account-transformer-prereg-v1.md")
SOURCES = ("handbook_experiment", "handbook_data", "sparkov_experiment", "sparkov_data", "account_sequence", "account_transformer", "evaluation")
HISTORY = {"transformer": True, "transformer_no_history": False}


def score_live_model(root: Path, table: Any, rows: np.ndarray) -> tuple[str, np.ndarray, float]:
    """The model LayerNet serves, applied unchanged; returns its version, scores and review threshold."""
    bundle = json.loads(next(root.glob("sparkov-account-transformer-v1/model.json")).read_text(encoding="utf-8"))
    weights, config = bundle_weight_arrays(bundle), TransformerConfig(**{**bundle["config"], "dropout": 0.0})
    logits = [numpy_forward(weights, config, *_float64(table, rows[i : i + 2048])) for i in range(0, rows.size, 2048)]
    return bundle["modelVersion"], apply_platt(bundle["calibration"], np.concatenate(logits)), float(bundle["thresholds"]["review"])


def _float64(table: Any, rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    features, mask = gather_batch(table, rows)
    return features.astype(np.float64), mask


def by_scenario(scores: np.ndarray, scenario: np.ndarray, threshold: float) -> dict[str, Any]:
    """Recall, and AP of each kind of fraud against legitimate rows only."""
    out = {}
    for kind in (1, 2, 3):
        rows = (scenario == kind) | (scenario == 0)
        out[f"scenario_{kind}"] = {
            "fraud": int((scenario == kind).sum()), "recall": float((scores[scenario == kind] >= threshold).mean()),
            "average_precision": float(average_precision_score(scenario[rows] == kind, scores[rows])),
        }
    return out


def run(output: Path, data_path: Path, models_root: Path) -> dict[str, Any]:
    names = [f"ml/src/layernet_ml/{name}.py" for name in SOURCES] + [PREREG.as_posix()]
    changed = _git("status", "--short", "--", *names)
    if changed:
        raise ValueError(f"Commit the plan and the code before running: {changed}")
    if (output / "selection-freeze.json").exists():
        raise FileExistsError("This run already froze its selection. It must not be repeated or continued.")
    torch.set_num_threads(4)
    torch.use_deterministic_algorithms(True)
    output.mkdir(parents=True, exist_ok=True)
    sources = {name: sha256_file(Path(name)) for name in names}
    path = output / "manifest.json"
    manifest = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {
        "experiment_id": EXPERIMENT_ID, "status": "started", "source_files": sources, "data_seed": DATA_SEED, "runtime": runtime_metadata(), "training": {}, "events": []}
    if manifest["source_files"] != sources:
        raise ValueError("The plan or the code changed since this run was started.")

    def record(event: str) -> None:
        manifest["events"].append({"utc": _now(), "event": event, "git_commit": _git("rev-parse", "HEAD")})
        _write_json(path, manifest)
        print(manifest["events"][-1], flush=True)

    record("started" if not manifest["events"] else "continued")
    if not data_path.exists():
        data_path.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(data_path, **{name: column.to_numpy() for name, column in simulate(DATA_SEED).items()})
    digest = sha256_file(data_path)
    if manifest.get("dataset", {}).get("sha256", digest) != digest:
        raise ValueError("The simulated data changed since this run was started.")
    with np.load(data_path) as stored:
        data, scenario = load_handbook(pd.DataFrame({name: stored[name] for name in stored.files}))
    manifest["dataset"] = {**data.intake, "file": data_path.name, "sha256": digest, "ratio_to_published": check_simulation(data.intake["all"])}
    record("data checked")

    rows = {name: data.rows(name) for name in ("train", "validation", "test")}
    y = {name: data.labels[r].astype(np.int64) for name, r in rows.items()}
    models: dict[str, list[Any]] = {arm: [] for arm in (*HISTORY, "xgboost_history")}
    for seed in SEEDS:
        for arm, with_history in HISTORY.items():
            key, file = f"{arm}-seed-{seed}", output / f"{arm}-seed-{seed}.pt"
            if key in manifest["training"]:
                if sha256_file(file) != manifest["training"][key]["sha256"]:
                    raise ValueError(f"{file.name} changed.")
                model = AccountTransformer(TransformerConfig())
                model.load_state_dict(torch.load(file, weights_only=True))
            else:
                model, details = train_transformer(data, seed, with_history=with_history)
                torch.save(model.state_dict(), file)
                manifest["training"][key] = {**details, "sha256": sha256_file(file)}
                record(f"{key} trained")
            models[arm].append(model.eval())
    matrices = {name: _aggregate_matrix(data.table, r) for name, r in rows.items()}
    for seed in SEEDS:
        model, details = train_xgboost(data, seed, matrices)
        model.save_model(str(output / f"xgboost_history-seed-{seed}.json"))
        manifest["training"][f"xgboost_history-seed-{seed}"] = {"best_iteration": details["best_iteration"]}
        models["xgboost_history"].append(model)
    record("xgboost trained")

    def score(split: str) -> dict[str, list[np.ndarray]]:
        return {arm: [score_transformer(m, data.table, rows[split], with_history=HISTORY[arm]) if arm in HISTORY else xgboost_margin(m, matrices[split]) for m in group]
                for arm, group in models.items()}

    validation = score("validation")
    thresholds = {arm: [select_f1_threshold(y["validation"], s) for s in group] for arm, group in validation.items()}
    _write_json(output / "selection-freeze.json", {"rule": "score >= threshold", "seeds": list(SEEDS), "thresholds": thresholds})
    record("thresholds frozen")

    record("test opened")
    test = score("test")
    version, live, live_threshold = score_live_model(models_root, data.table, rows["test"])
    accounts, kinds = data.table.account_codes[rows["test"]], scenario[rows["test"]]
    np.savez_compressed(output / "test-scores.npz", labels=y["test"], accounts=accounts, scenario=kinds, live_model=live,
                        **{f"{arm}_{seed}": s for arm, group in test.items() for seed, s in zip(SEEDS, group)})
    record("test scored")
    results = {arm: [{"seed": seed, "validation": evaluate_scores(y["validation"], validation[arm][i], thresholds[arm][i]),
                      "test": evaluate_scores(y["test"], test[arm][i], thresholds[arm][i]), "test_by_scenario": by_scenario(test[arm][i], kinds, thresholds[arm][i])}
                     for i, seed in enumerate(SEEDS)] for arm in models}
    pairs = [("transformer", "transformer_no_history"), ("transformer", "xgboost_history")]
    ap = {arm: [r["test"]["average_precision"] for r in runs] for arm, runs in results.items()}
    by_seed = {f"{a} - {b}": seed_interval([p - q for p, q in zip(ap[a], ap[b])]) for a, b in pairs}
    by_account = account_bootstrap(y["test"], accounts, test, pairs, BOOTSTRAP_RESAMPLES, BOOTSTRAP_SEED)

    def verdict(key: str) -> str:
        intervals = [by_seed[key]["t_interval_95"], by_account["comparisons"][key]["percentile_95_interval"]]
        return "higher" if all(low > 0 for low, _ in intervals) else "lower" if all(high < 0 for _, high in intervals) else "not established"

    manifest.update(
        results=results, by_seed=by_seed, by_account=by_account, verdicts={key: verdict(key) for key in by_seed},
        live_model={"version": version, "test": evaluate_scores(y["test"], live, live_threshold), "test_by_scenario": by_scenario(live, kinds, live_threshold)},
        max_history=MAX_HISTORY, outputs={"test-scores.npz": sha256_file(output / "test-scores.npz")}, status="complete",
    )
    record("completed")
    return {"mean_test_ap": {arm: float(np.mean(v)) for arm, v in ap.items()}, "verdicts": manifest["verdicts"], "live_model_ap": manifest["live_model"]["test"]["average_precision"]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output", type=Path, default=Path("ml/artifacts") / EXPERIMENT_ID)
    parser.add_argument("--data", type=Path, default=Path("ml/data/handbook/transactions-v1.npz"))
    parser.add_argument("--models", type=Path, default=Path("models/account-transformer"))
    args = parser.parse_args()
    print(json.dumps(run(args.output, args.data, args.models), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Diagnostics for open research questions Q2, Q3 and Q4 (ml/research/OPEN_RESEARCH_QUESTIONS.md).

Read-only: uses saved models, scores and source data. Nothing is trained, no
threshold or model is selected, and no artifact is changed. Everything here
was looked at after the test sets had been opened, so it is descriptive.

    python ml/research/tools/open_question_diagnostics.py q2 q3 q4 --root ml --out report.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import zipfile
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

BOOTSTRAP_SEED = 20261222
BOOTSTRAP_REPLICATES = 2000
SEEDS = (42, 123, 2026)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def q2(root: Path) -> dict:
    """Do current-only seeds 42 and 2026 hold the same model, or only the same ranking?"""
    from layernet_ml.paysim_temporal import MODEL_INPUT_FEATURES

    models = {s: joblib.load(root / f"artifacts/paysim-history-ablation-v1/seed-{s}/current_only.joblib") for s in SEEDS}
    replay = root / "artifacts/paysim-history-ablation-v1-test-replay-v1"
    columns = ["current_only_score", "current_only_threshold"]
    frames = {s: pd.read_csv(replay / f"test-predictions-seed-{s}.csv.gz", usecols=columns) for s in SEEDS}
    scores = {s: f["current_only_score"].to_numpy() for s, f in frames.items()}

    def never_opposite(a: np.ndarray, b: np.ndarray) -> bool:
        """True when no two rows are ordered one way by a and the other way by b (ties allowed)."""
        return bool((np.diff(b[np.lexsort((b, a))]) >= 0).all())

    flags = {s: (f["current_only_score"] >= f["current_only_threshold"]).to_numpy() for s, f in frames.items()}
    pairs = {}
    for a, b in ((42, 2026), (42, 123)):
        pairs[f"{a} vs {b}"] = {
            "coefficients_equal": bool(np.array_equal(models[a].coef_, models[b].coef_)),
            "scores_equal": bool(np.array_equal(scores[a], scores[b])),
            "no_two_rows_ordered_oppositely": never_opposite(scores[a], scores[b]),
            "flagged_sets_equal": bool(np.array_equal(flags[a], flags[b])),
        }
    return {
        "coefficients": {
            s: dict(zip([*MODEL_INPUT_FEATURES, "intercept"], [round(float(v), 6) for v in (*m.coef_[0], m.intercept_[0])]))
            for s, m in models.items()
        },
        "distinct_scores": {s: len(np.unique(v)) for s, v in scores.items()},
        "test_rows": len(scores[42]),
        "pairs": pairs,
    }


def q3(root: Path) -> dict:
    """What separates the frauds all three Transformer seeds flag from the ones they all miss?"""
    seeds_dir = root / "artifacts/paysim-transformer-seeds-v1"
    labels = np.load(seeds_dir / "test-labels.npz")["labels"]
    saved = np.load(seeds_dir / "test-scores.npz")
    scores = {s: saved[f"seed_{s}"] for s in SEEDS}
    freeze = json.loads((seeds_dir / "selection-freeze.json").read_text())
    thresholds = {s: float(freeze["seeds"][str(s)]["threshold"]) for s in SEEDS}
    export = pd.read_csv(
        root / "artifacts/paysim-temporal-v1/test-predictions-v1.csv.gz",
        usecols=["source_data_row_ordinal", "target_step", "ground_truth_label_evaluation_only", "temporal_transformer_score"],
    )
    # The export and the seed run read the same rows in the same order; seed 42 repeats the exported model.
    if not np.array_equal(export["ground_truth_label_evaluation_only"], labels):
        raise ValueError("Export rows do not line up with the seed run's labels.")
    if not np.allclose(export["temporal_transformer_score"], scores[42], atol=1e-6):
        raise ValueError("Export scores do not line up with seed 42.")
    flagged = {s: scores[s] >= thresholds[s] for s in SEEDS}
    fraud = labels == 1
    same = all(np.array_equal(flagged[42] & fraud, flagged[s] & fraud) for s in SEEDS)

    ordinals = export.loc[fraud, "source_data_row_ordinal"].to_numpy()
    rows = read_paysim_targets(root, ordinals)
    rows["flagged"] = flagged[42][fraud]
    groups = {}
    for name, part in (("flagged", rows[rows.flagged]), ("missed", rows[~rows.flagged])):
        groups[name] = {
            "frauds": len(part),
            "by_type": part["type"].value_counts().to_dict(),
            "with_history": int((part["history"] > 0).sum()),
            "history_transactions_median": float(part["history"].median()),
            "amount_quantiles_0_25_50_75_100": [round(float(v), 2) for v in part["amount"].quantile([0, 0.25, 0.5, 0.75, 1])],
        }
    cells = rows.groupby(["type", rows["history"].gt(0).rename("has_history")])["flagged"].agg(["size", "sum"]).reset_index()
    margins = {
        s: {
            "threshold": thresholds[s],
            "lowest_flagged_fraud_score": float(scores[s][fraud & flagged[s]].min()),
            "highest_missed_fraud_score": float(scores[s][fraud & ~flagged[s]].max()),
        }
        for s in SEEDS
    }
    return {
        "same_frauds_flagged_by_all_seeds": same,
        "groups": groups,
        "by_type_and_history": [
            {"type": r["type"], "has_history": bool(r["has_history"]), "frauds": int(r["size"]), "flagged": int(r["sum"])}
            for r in cells.to_dict("records")
        ],
        "score_margins": margins,
        "amount_cut_without_history": {kind: amount_cut(part) for kind, part in rows[rows["history"] == 0].groupby("type")},
    }


def amount_cut(part: pd.DataFrame) -> dict:
    """The one amount limit that best reproduces the flags inside one transaction type."""
    amounts, flags = part["amount"].to_numpy(), part["flagged"].to_numpy()
    if flags.all() or not flags.any():
        return {"all_flagged" if flags.all() else "none_flagged": len(part)}
    agree = [(int(((amounts >= value) == flags).sum()), float(value)) for value in np.unique(amounts)]
    count, value = max(agree)
    return {"amount_at_least": value, "agrees_with_flag": count, "of": len(part)}


def read_paysim_targets(root: Path, ordinals: np.ndarray) -> pd.DataFrame:
    """Type, amount and number of strictly earlier-step transactions of the same recipient, per target row."""
    contract = json.loads((root / "reports/paysim-sequence-contract-v1.json").read_text())["source"]
    archive = root / "data/paysim" / Path(contract["archive"].replace("\\", "/")).name
    if sha256(archive) != contract["archive_sha256"]:
        raise ValueError("The PaySim archive does not match the sequence contract.")

    def chunks():
        with zipfile.ZipFile(archive) as bundle, bundle.open(contract["csv_member"]) as handle:
            yield from pd.read_csv(handle, usecols=["step", "type", "amount", "nameDest", "isFraud"], chunksize=500_000)

    targets = pd.concat([chunk[chunk.index.isin(ordinals)] for chunk in chunks()])
    # Every requested row is a fraud, so a shifted row numbering cannot go unnoticed.
    if len(targets) != len(ordinals) or not (targets["isFraud"] == 1).all():
        raise ValueError("Row ordinals do not point at the frauds in the source file.")
    recipients = set(targets["nameDest"])
    events = pd.concat([chunk.loc[chunk["nameDest"].isin(recipients), ["step", "nameDest"]] for chunk in chunks()])
    steps = {name: np.sort(group.to_numpy()) for name, group in events.groupby("nameDest")["step"]}
    targets = targets.loc[ordinals].copy()
    targets["history"] = [int(np.searchsorted(steps[name], step)) for name, step in zip(targets["nameDest"], targets["step"])]
    return targets.reset_index(drop=True)


def average_precision(order_labels: np.ndarray, order_weights: np.ndarray, starts: np.ndarray) -> float:
    """AP with tied scores grouped (as layernet_ml.evaluation); rows are sorted by score, highest first."""
    positives = np.add.reduceat(order_weights * order_labels, starts)
    totals = np.add.reduceat(order_weights, starts)
    true_positives = np.cumsum(positives)
    seen = np.cumsum(totals)
    return float(np.sum(positives * true_positives / np.maximum(seen, 1)) / true_positives[-1])


def q4(root: Path) -> dict:
    """Stratified bootstrap of the single-run ULB test results (74 frauds)."""
    from layernet_ml.data import chronological_split, validate_dataset
    from layernet_ml.ensemble import _score_final_test, _standardize

    dataset = root / "data/raw/creditcard.csv"
    manifest = json.loads((root / "artifacts/ensemble-v1/manifest.json").read_text())
    if sha256(dataset) != manifest["dataset"]["raw_csv_sha256"]:
        raise ValueError("creditcard.csv does not match the recorded hash.")
    reference_file = root / "artifacts/ensemble-v1/normalization_reference_scores.npz"
    if sha256(reference_file) != manifest["normalization"]["reference_sha256"]:
        raise ValueError("The normalization reference does not match its recorded hash.")
    for family, record in manifest["component_artifacts"].items():
        if sha256((root / "artifacts/ensemble-v1" / record["artifact"]).resolve()) != record["model_sha256"]:
            raise ValueError(f"The {family} model does not match its recorded hash.")

    frame, _ = validate_dataset(pd.read_csv(dataset))
    test = chronological_split(frame)[2]
    stored = np.load(reference_file)
    references = {name: stored[name] for name in ("xgboost", "random_forest", "isolation_forest")}
    scores = _score_final_test(root / "artifacts", test, references)
    standardized = _standardize(scores, references)
    weights = manifest["selection"]["selected_weights"]
    scores["ensemble"] = sum(float(weights[name]) * standardized[name] for name in references)
    labels = test["Class"].to_numpy(dtype=np.float64)

    prepared = {}
    for name, values in scores.items():
        order = np.argsort(-values, kind="stable")
        ordered = values[order]
        prepared[name] = (order, labels[order], np.r_[0, np.flatnonzero(np.diff(ordered)) + 1])
    ones = np.ones(len(labels))
    observed = {name: average_precision(lab, ones[order], starts) for name, (order, lab, starts) in prepared.items()}

    generator = np.random.default_rng(BOOTSTRAP_SEED)
    positive, negative = np.flatnonzero(labels == 1), np.flatnonzero(labels == 0)
    draws = {name: np.empty(BOOTSTRAP_REPLICATES) for name in prepared}
    for replicate in range(BOOTSTRAP_REPLICATES):
        counts = np.zeros(len(labels))
        for rows in (positive, negative):
            counts[rows] = np.bincount(generator.integers(0, len(rows), len(rows)), minlength=len(rows))
        for name, (order, lab, starts) in prepared.items():
            draws[name][replicate] = average_precision(lab, counts[order], starts)

    interval = lambda values: [round(float(v), 4) for v in np.percentile(values, [2.5, 97.5])]
    names = list(prepared)
    return {
        "test_rows": len(labels),
        "test_frauds": len(positive),
        "replicates": BOOTSTRAP_REPLICATES,
        "bootstrap_seed": BOOTSTRAP_SEED,
        "average_precision": {name: {"observed": observed[name], "interval_95": interval(draws[name])} for name in names},
        "recorded_ensemble_average_precision": manifest["test_metrics"]["average_precision"],
        "paired_differences": {
            f"{a} minus {b}": {"observed": round(observed[a] - observed[b], 4), "interval_95": interval(draws[a] - draws[b])}
            for i, a in enumerate(names) for b in names[i + 1:]
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("questions", nargs="+", choices=["q2", "q3", "q4"])
    parser.add_argument("--root", type=Path, default=Path("ml"), help="folder holding artifacts/, data/ and reports/")
    parser.add_argument("--out", type=Path)
    arguments = parser.parse_args()
    sys.path.insert(0, str(arguments.root.resolve() / "src"))
    result = {name: globals()[name](arguments.root) for name in arguments.questions}
    text = json.dumps(result, indent=2)
    if arguments.out:
        arguments.out.write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()

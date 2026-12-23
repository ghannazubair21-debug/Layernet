"""PaySim experiments for open questions Q1 and Q7 and the repeat of the Phase 16 ablation.

``seeds``: 30 fresh seeds of the unchanged Phase 16 SGD pair, trained in one pass over the training split,
compared with each other and with the three saved Transformers. Plan: ``paysim-sgd-seeds-prereg-v2.md``.
``attention``: descriptive analysis of the three saved Transformers. Plan: ``paysim-transformer-attention-prereg-v1.md``.

Run from the repository root. Existing artifacts are read and hash-checked, never written.
"""

from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path
from typing import Any, Iterator

import joblib
import numpy as np
import scipy.stats
import torch
from sklearn.metrics import average_precision_score

from .paysim_ablation import make_arm_features
from .paysim_data import PaySimSequenceReader, open_paysim_sequence_reader
from .paysim_temporal import (
    PaySimTemporalTransformer,
    _training_class_counts,
    choose_validation_f1_threshold,
    encode_sequence_batch,
    make_sgd_classifier,
    sha256_file,
)
from .paysim_transformer_seeds import _now, _write_json, evaluate, load_transformer, runtime_metadata
from .paysim_transformer_seeds import _git

SEEDS_ID, ATTENTION_ID = "paysim-sgd-seeds-v2", "paysim-transformer-attention-v1"
SEEDS_PREREG = Path("ml/reports/paysim-sgd-seeds-prereg-v2.md")
ATTENTION_PREREG = Path("ml/reports/paysim-transformer-attention-prereg-v1.md")
ARMS = ("current_only", "history_enabled")
OLD_SEEDS = (42, 123, 2026)
FRESH_SEEDS = tuple(range(1001, 1031))
TRAIN_BATCH, SCORE_BATCH = 4096, 8192
BOOTSTRAP_REPLICATES, BOOTSTRAP_SEED = 10_000, 20261223
CONFIDENCE = 0.975  # two primary comparisons share a 5% budget
SOURCES = ("paysim_open_questions", "paysim_ablation", "paysim_transformer_seeds", "paysim_temporal", "paysim_data", "evaluation")


def batches(reader: PaySimSequenceReader, split: str, size: int) -> Iterator[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Encoded tokens, padding masks, labels and target steps in reader order."""
    pending = []
    for example in reader.iter_examples({split}):
        pending.append(example)
        if len(pending) == size:
            yield (*encode_sequence_batch(pending), np.asarray([e.target_step for e in pending], dtype=np.int16))
            pending.clear()
    if pending:
        yield (*encode_sequence_batch(pending), np.asarray([e.target_step for e in pending], dtype=np.int16))


def mean_interval(values: list[float], confidence: float = CONFIDENCE) -> dict[str, Any]:
    n, mean, sd = len(values), float(np.mean(values)), float(np.std(values, ddof=1))
    half = float(scipy.stats.t.ppf((1 + confidence) / 2, n - 1)) * sd / math.sqrt(n)
    return {"n": n, "mean": mean, "sample_sd": sd, "minimum": min(values), "maximum": max(values), "interval": [mean - half, mean + half], "confidence": confidence}


def welch_interval(a: list[float], b: list[float], confidence: float = CONFIDENCE) -> dict[str, Any]:
    va, vb = np.var(a, ddof=1) / len(a), np.var(b, ddof=1) / len(b)
    df = (va + vb) ** 2 / (va**2 / (len(a) - 1) + vb**2 / (len(b) - 1))
    difference = float(np.mean(a) - np.mean(b))
    half = float(scipy.stats.t.ppf((1 + confidence) / 2, df) * math.sqrt(va + vb))
    return {"difference": difference, "degrees_of_freedom": float(df), "interval": [difference - half, difference + half], "confidence": confidence}


class DayBlockAP:
    """Average Precision of one score vector for any whole-day weights, without sorting again."""

    def __init__(self, labels: np.ndarray, scores: np.ndarray, day: np.ndarray, days: int) -> None:
        order = np.argsort(-scores, kind="stable")
        ranked, y, d = scores[order], labels[order], day[order]
        ends = np.append(np.flatnonzero(np.diff(ranked)), len(ranked) - 1)  # last row of each group of tied scores
        starts = np.append(0, ends[:-1] + 1)
        positives = np.add.reduceat(y.astype(np.int64), starts)
        keep = positives > 0  # only groups with fraud change recall
        ends = ends[keep]
        self.all = np.column_stack([np.cumsum(d == k)[ends] for k in range(days)])
        self.fraud = np.column_stack([np.cumsum((d == k) & (y == 1))[ends] for k in range(days)])

    def __call__(self, weights: np.ndarray) -> float:
        fraud, total = self.fraud @ weights, self.all @ weights
        gained = np.diff(fraud, prepend=0)
        precision = np.divide(fraud, total, out=np.zeros(len(total)), where=total > 0)
        return float((gained * precision).sum() / fraud[-1])


def _start(experiment: str, prereg: Path, output: Path) -> tuple[dict[str, Any], Any]:
    names = [f"ml/src/layernet_ml/{name}.py" for name in SOURCES] + [prereg.as_posix()]
    changed = _git("status", "--short", "--", *names)
    if changed:
        raise ValueError(f"Commit the plan and the code before running: {changed}")
    output.mkdir(parents=True, exist_ok=False)
    manifest: dict[str, Any] = {
        "experiment_id": experiment, "created_utc": _now(), "status": "started", "runtime": runtime_metadata(),
        "git_commit": _git("rev-parse", "HEAD"), "source_files": {name: sha256_file(Path(name)) for name in names}, "events": [],
    }

    def record(event: str) -> None:
        manifest["events"].append({"utc": _now(), "event": event})
        _write_json(output / "manifest.json", manifest)
        print(manifest["events"][-1], flush=True)

    record("started")
    return manifest, record


def _saved_transformers(root: Path) -> dict[int, PaySimTemporalTransformer]:
    folder = root / "paysim-transformer-seeds-v1"
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    return {s: load_transformer(folder / f"seed-{s}" / "temporal_transformer.pt", manifest["training"]["seeds"][str(s)]["artifact_sha256"]) for s in OLD_SEEDS}


def _saved_scores(root: Path) -> tuple[np.ndarray, dict[int, np.ndarray]]:
    folder = root / "paysim-transformer-seeds-v1"
    outputs = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))["outputs"]
    for key in ("test_scores", "test_labels"):
        if sha256_file(folder / outputs[key]["path"]) != outputs[key]["sha256"]:
            raise ValueError(f"Saved Transformer {key} changed.")
    with np.load(folder / "test-labels.npz") as labels, np.load(folder / "test-scores.npz") as scores:
        return labels["labels"], {s: scores[f"seed_{s}"] for s in OLD_SEEDS}


def _score(reader: PaySimSequenceReader, split: str, models: dict[tuple[int, str], Any], path: Path) -> tuple[np.ndarray, np.ndarray, np.memmap]:
    count = next(int(s["customer_recipient_targets"]) for s in reader.audit["splits"] if s["name"] == split)
    scores = np.lib.format.open_memmap(path, mode="w+", dtype=np.float64, shape=(len(models), count))
    labels, steps, seen = [], [], 0
    for tokens, _, y, step in batches(reader, split, SCORE_BATCH):
        inputs = dict(zip(ARMS, make_arm_features(tokens)))
        for row, ((_, arm), model) in enumerate(models.items()):
            scores[row, seen : seen + len(y)] = model.decision_function(inputs[arm])
        labels.append(y)
        steps.append(step)
        seen += len(y)
    if seen != count:
        raise ValueError(f"{split} yielded {seen} targets; expected {count}.")
    scores.flush()
    return np.concatenate(labels), np.concatenate(steps), scores


def run_seeds(reader: PaySimSequenceReader, artifacts: Path, output: Path) -> dict[str, Any]:
    manifest, record = _start(SEEDS_ID, SEEDS_PREREG, output)
    negative, positive = _training_class_counts(reader)
    models = {(s, arm): make_sgd_classifier(negative / positive, seed=s) for s in (*OLD_SEEDS, *FRESH_SEEDS) for arm in ARMS}
    orders = {s: np.random.default_rng(s) for s in (*OLD_SEEDS, *FRESH_SEEDS)}
    classes, seen, started = np.asarray([0, 1], dtype=np.int64), 0, time.perf_counter()
    for tokens, _, labels, _ in batches(reader, "train", TRAIN_BATCH):
        inputs = dict(zip(ARMS, make_arm_features(tokens)))
        for seed, rng in orders.items():
            order = rng.permutation(len(labels))
            for arm in ARMS:
                models[seed, arm].partial_fit(inputs[arm][order], labels[order], classes=classes)
        seen += len(labels)
    if seen != negative + positive:
        raise ValueError(f"Training yielded {seen} targets; expected {negative + positive}.")
    for (seed, arm), model in models.items():
        joblib.dump(model, output / f"seed-{seed}-{arm}.joblib")
    reproduced = {
        f"{s}/{arm}": bool(np.array_equal(models[s, arm].coef_, old.coef_) and np.array_equal(models[s, arm].intercept_, old.intercept_))
        for s in OLD_SEEDS for arm in ARMS
        for old in [joblib.load(artifacts / "paysim-history-ablation-v1" / f"seed-{s}" / f"{arm}.joblib")]
    }
    manifest["training"] = {"targets": seen, "seconds": time.perf_counter() - started, "phase16_models_reproduced_exactly": reproduced}
    record("trained")
    if not all(reproduced.values()):
        raise ValueError("The old seeds do not reproduce the Phase 16 models, so this is not the same procedure.")

    fresh = {key: model for key, model in models.items() if key[0] in FRESH_SEEDS}
    labels, _, scores = _score(reader, "validation", fresh, output / "validation-scores.npy")
    thresholds = {f"{s}/{arm}": choose_validation_f1_threshold(labels, scores[i])[0] for i, (s, arm) in enumerate(fresh)}
    _write_json(output / "selection-freeze.json", {"rule": "score >= threshold", "thresholds": thresholds})
    manifest["selection_freeze_sha256"] = sha256_file(output / "selection-freeze.json")
    record("thresholds_frozen")

    record("test_opened")
    labels, steps, scores = _score(reader, "test", fresh, output / "test-scores.npy")
    old_labels, transformer = _saved_scores(artifacts)
    if not np.array_equal(labels, old_labels):
        raise ValueError("Test rows are not in the order of the saved Transformer scores.")
    np.savez_compressed(output / "test-rows.npz", labels=labels.astype(np.int8), steps=steps)
    record("test_scored")

    metrics = {f"{s}/{arm}": evaluate(labels, np.asarray(scores[i]), thresholds[f"{s}/{arm}"]) for i, (s, arm) in enumerate(fresh)}
    ap = {arm: [metrics[f"{s}/{arm}"]["average_precision"] for s in FRESH_SEEDS] for arm in ARMS}
    transformer_ap = [float(average_precision_score(labels, transformer[s])) for s in OLD_SEEDS]

    day = (steps.astype(np.int64) - 1) // 24
    names, day = np.unique(day, return_inverse=True)
    curves = {arm: [DayBlockAP(labels, np.asarray(scores[i]), day, len(names)) for i, (_, a) in enumerate(fresh) if a == arm] for arm in ARMS}
    curves["transformer"] = [DayBlockAP(labels, transformer[s], day, len(names)) for s in OLD_SEEDS]
    mean_ap = lambda weights: {arm: float(np.mean([curve(weights) for curve in group])) for arm, group in curves.items()}
    check = mean_ap(np.ones(len(names)))
    if not np.allclose([check["current_only"], check["history_enabled"], check["transformer"]], [np.mean(ap["current_only"]), np.mean(ap["history_enabled"]), np.mean(transformer_ap)], rtol=0, atol=1e-9):
        raise ValueError("Day-block Average Precision does not equal the ordinary value.")
    rng, draws = np.random.default_rng(BOOTSTRAP_SEED), {"history": [], "transformer": []}
    for _ in range(BOOTSTRAP_REPLICATES):
        value = mean_ap(np.bincount(rng.integers(0, len(names), len(names)), minlength=len(names)))
        draws["history"].append(value["history_enabled"] - value["current_only"])
        draws["transformer"].append(value["transformer"] - value["history_enabled"])
    tail = (1 - CONFIDENCE) / 2 * 100
    by_day = {key: {"interval": [float(v) for v in np.percentile(d, [tail, 100 - tail])], "confidence": CONFIDENCE} for key, d in draws.items()}

    differences = [h - c for h, c in zip(ap["history_enabled"], ap["current_only"])]
    seeds = {"history": mean_interval(differences), "transformer": welch_interval(transformer_ap, ap["history_enabled"])}

    def verdict(key: str) -> str:
        low = [seeds[key]["interval"][0] > 0, by_day[key]["interval"][0] > 0]
        high = [seeds[key]["interval"][1] < 0, by_day[key]["interval"][1] < 0]
        return "higher" if all(low) else "lower" if all(high) else "not established"

    manifest.update(
        test_metrics=metrics, transformer_test_average_precision=dict(zip(map(str, OLD_SEEDS), transformer_ap)),
        summary={
            "average_precision": {arm: mean_interval(values, 0.95) for arm, values in ap.items()},
            "history_minus_current": {"by_seed": seeds["history"], "by_day": by_day["history"], "seeds_with_positive_difference": sum(d > 0 for d in differences), "verdict": verdict("history")},
            "transformer_minus_history_sgd": {"by_seed": seeds["transformer"], "by_day": by_day["transformer"], "sgd_seeds_below_every_transformer": sum(v < min(transformer_ap) for v in ap["history_enabled"]), "verdict": verdict("transformer")},
            "test_days": len(names), "bootstrap_replicates": BOOTSTRAP_REPLICATES,
        },
        outputs={name: sha256_file(output / name) for name in ("test-scores.npy", "test-rows.npz")}, status="complete",
    )
    record("completed")
    return manifest["summary"]


def attention_forward(model: PaySimTemporalTransformer, tokens: torch.Tensor, mask: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    """Logits and the current token's attention per head: (batch,), (batch, heads, 18)."""
    (layer,) = model.encoder.layers
    x = model.input_projection(tokens) + model.position_embedding(torch.arange(tokens.shape[1]).unsqueeze(0))
    attended, weights = layer.self_attn(x, x, x, key_padding_mask=mask, need_weights=True, average_attn_weights=False)
    x = layer.norm1(x + attended)
    x = layer.norm2(x + layer.linear2(layer.activation(layer.linear1(x))))
    return model.output_head(x[:, -1, :]).squeeze(-1), weights[:, :, -1, :]


def run_attention(reader: PaySimSequenceReader, artifacts: Path, output: Path) -> dict[str, Any]:
    manifest, record = _start(ATTENTION_ID, ATTENTION_PREREG, output)
    models, (saved_labels, saved_scores) = _saved_transformers(artifacts), _saved_scores(artifacts)
    frozen = json.loads((artifacts / "paysim-transformer-seeds-v1" / "selection-freeze.json").read_text(encoding="utf-8"))["seeds"]
    torch.set_num_threads(4)
    slots = 17
    masked = {s: [] for s in OLD_SEEDS}
    kept: dict[str, list[np.ndarray]] = {"label": [], "length": []} | {f"{k}_{s}": [] for s in OLD_SEEDS for k in ("attention", "effect")}
    lengths, largest_gap, seen = [], 0.0, 0
    with torch.no_grad():
        for tokens_, mask_, labels, _ in batches(reader, "test", SCORE_BATCH):
            tokens, mask = torch.from_numpy(tokens_), torch.from_numpy(mask_)
            length = (~mask_[:, :-1]).sum(1)
            lengths.append(length)
            none = mask.clone()
            none[:, :-1] = True
            rows = np.arange(seen, seen + len(labels))
            pick = np.flatnonzero((length > 0) & ((labels == 1) | (rows % 50 == 0)))
            kept["label"].append(labels[pick])
            kept["length"].append(length[pick])
            t, m = tokens[pick], mask[pick]
            for seed, model in models.items():
                logits, attention = attention_forward(model, t, m)
                if len(pick):
                    largest_gap = max(largest_gap, float(np.abs(logits.numpy() - saved_scores[seed][rows[pick]]).max()))
                effect = np.zeros((len(pick), slots), dtype=np.float32)
                for slot in range(slots):
                    present = np.flatnonzero(~mask_[pick][:, slot])
                    if len(present):
                        without = m[present].clone()
                        without[:, slot] = True
                        effect[present, slot] = (logits[present] - model(t[present], without)).numpy()
                kept[f"attention_{seed}"].append(attention.numpy())
                kept[f"effect_{seed}"].append(effect)
                masked[seed].append(model(tokens, none).numpy().astype(np.float64))
            seen += len(labels)
    if seen != len(saved_labels) or largest_gap > 1e-4:
        raise ValueError(f"The recomputed scores differ from the saved ones by up to {largest_gap}.")
    data = {k: np.concatenate(v) for k, v in kept.items()}
    np.savez_compressed(output / "sample.npz", **data)
    lengths_all = np.concatenate(lengths)
    result: dict[str, Any] = {
        "largest_logit_difference_from_saved": largest_gap,
        "test_rows": {name: {"rows": int(k.sum()), "without_history": int((k & (lengths_all == 0)).sum())} for name, k in (("fraud", saved_labels == 1), ("not_fraud", saved_labels == 0))},
        "sample": {"fraud": int((data["label"] == 1).sum()), "not_fraud": int((data["label"] == 0).sum())}, "seeds": {},
    }
    present = np.arange(slots)[None, :] >= slots - data["length"][:, None]  # left padded: the last slot is the most recent bucket
    for seed in OLD_SEEDS:
        a, e, threshold = data[f"attention_{seed}"], data[f"effect_{seed}"], frozen[str(seed)]["threshold"]
        without = np.concatenate(masked[seed])
        history = a[:, :, :-1].mean(1)
        many = np.flatnonzero(data["length"] >= 3)
        ranks = [scipy.stats.spearmanr(history[i][present[i]], np.abs(e[i][present[i]])).statistic for i in many]
        groups = {name: data["label"] == value for name, value in (("fraud", 1), ("not_fraud", 0))}
        result["seeds"][str(seed)] = {
            "attention_on_current_transaction": {name: [float(v) for v in a[g][:, :, -1].mean(0)] for name, g in groups.items()},
            "mean_attention_by_recency": [float(history[present[:, k], k].mean()) for k in range(slots - 1, -1, -1)],
            "mean_absolute_effect_by_recency": [float(np.abs(e[present[:, k], k]).mean()) for k in range(slots - 1, -1, -1)],
            "attention_effect_rank_correlation": {"rows": len(many), "median": float(np.nanmedian(ranks)), "quartiles": [float(v) for v in np.nanpercentile(ranks, [25, 75])]},
            "average_precision": {"with_history": float(average_precision_score(saved_labels, saved_scores[seed])), "history_hidden": float(average_precision_score(saved_labels, without))},
            "flagged_at_frozen_threshold": {
                name: {"with_history": int((saved_scores[seed][k] >= threshold).sum()), "history_hidden": int((without[k] >= threshold).sum())}
                for name, k in (("fraud", saved_labels == 1), ("not_fraud", saved_labels == 0))
            },
        }
    manifest.update(result=result, outputs={"sample.npz": sha256_file(output / "sample.npz")}, status="complete")
    record("completed")
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("experiments", nargs="+", choices=("seeds", "attention"))
    parser.add_argument("--archive", type=Path, default=Path("ml/data/paysim/paysim-author-release-v2.zip"))
    parser.add_argument("--artifacts", type=Path, default=Path("ml/artifacts"), help="folder with the earlier PaySim artifacts")
    parser.add_argument("--output-root", type=Path, default=Path("ml/artifacts"))
    args = parser.parse_args(argv)
    reader = open_paysim_sequence_reader(args.archive)
    for name in args.experiments:
        run, experiment = {"seeds": (run_seeds, SEEDS_ID), "attention": (run_attention, ATTENTION_ID)}[name]
        print(json.dumps(run(reader, args.artifacts, args.output_root / experiment), indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

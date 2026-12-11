"""Tests for the account-sequence contract, the Transformer export and the Sparkov intake.

All inputs here are small constructed fixtures, not dataset rows.
"""
from __future__ import annotations

import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import torch

from layernet_ml.account_sequence import (
    CHANNELS,
    FEATURE_COUNT,
    MAX_HISTORY,
    SEQUENCE_LENGTH,
    SequenceEvent,
    build_account_table,
    channel_from_sparkov_category,
    encode_sequence,
    gather_batch,
    history_aggregates,
)
from layernet_ml.account_transformer import (
    AccountTransformer,
    ServingPolicy,
    TransformerConfig,
    build_serving_bundle,
    bundle_weight_arrays,
    canonical_weights_sha256,
    numpy_forward,
)
from layernet_ml.sparkov_data import SparkovIntakeError, load_sparkov
from layernet_ml.sparkov_experiment import (
    account_bootstrap,
    apply_platt,
    build_parity_fixtures,
    calibration_report,
    fit_platt,
    select_f1_threshold,
    select_precision_threshold,
)

EPOCH = datetime(1970, 1, 1)


def _table(events: list[tuple[int, datetime, float, str]]):
    events = sorted(events, key=lambda e: (e[0], e[1]))
    return build_account_table(
        account_codes=np.array([e[0] for e in events]),
        seconds=np.array([int((e[1] - EPOCH).total_seconds()) for e in events]),
        hour=np.array([e[1].hour + e[1].minute / 60 for e in events]),
        weekday=np.array([e[1].weekday() for e in events]),
        amount=np.array([e[2] for e in events]),
        channel_code=np.array([CHANNELS.index(e[3]) for e in events]),
    ), events


class SequenceContractTests(unittest.TestCase):
    def test_channel_mapping_uses_only_suffix(self) -> None:
        self.assertEqual(channel_from_sparkov_category("grocery_pos"), "pos")
        self.assertEqual(channel_from_sparkov_category("shopping_net"), "web")
        self.assertEqual(channel_from_sparkov_category("travel"), "unknown")

    def test_vectorised_batch_matches_reference_encoder(self) -> None:
        start = datetime(2026, 1, 1, 8)
        events = [(0, start + timedelta(hours=7 * i, minutes=i), 10.0 + i, CHANNELS[i % 3]) for i in range(45)]
        events += [(1, start + timedelta(hours=3 * i), 5.0 * i, "pos") for i in range(4)]
        table, ordered = _table(events)
        rows = np.arange(len(ordered))
        features, mask = gather_batch(table, rows)
        for row in rows:
            account, moment, amount, channel = ordered[row]
            history = [SequenceEvent(t, a, c) for acc, t, a, c in ordered if acc == account and t < moment]
            expected, expected_mask = encode_sequence(SequenceEvent(moment, amount, channel), history)
            np.testing.assert_array_equal(mask[row], expected_mask)
            np.testing.assert_allclose(features[row], expected, atol=1e-6)

    def test_history_excludes_same_time_and_other_accounts_and_is_capped(self) -> None:
        start = datetime(2026, 1, 1)
        events = [(0, start + timedelta(minutes=i), 1.0, "pos") for i in range(40)]
        events.append((0, start + timedelta(minutes=39), 2.0, "web"))  # tie with the last event
        events.append((1, start + timedelta(minutes=50), 3.0, "web"))
        table, ordered = _table(events)
        lengths = table.history_end - table.history_start
        self.assertEqual(lengths[0], 0)
        self.assertEqual(lengths.max(), MAX_HISTORY)
        tie_rows = [i for i, e in enumerate(ordered) if e[0] == 0 and e[1] == start + timedelta(minutes=39)]
        self.assertTrue(all(table.history_end[i] == tie_rows[0] for i in tie_rows))
        other = [i for i, e in enumerate(ordered) if e[0] == 1][0]
        self.assertEqual(lengths[other], 0)

    def test_history_must_be_strictly_earlier(self) -> None:
        now = datetime(2026, 1, 1, 12)
        with self.assertRaises(ValueError):
            encode_sequence(SequenceEvent(now, 1.0, "pos"), [SequenceEvent(now, 1.0, "pos")])

    def test_aggregates_are_causal(self) -> None:
        start = datetime(2026, 1, 1)
        table, ordered = _table([(0, start + timedelta(hours=i), float(10 ** i), "web") for i in range(3)])
        matrix, names = history_aggregates(table, np.arange(3))
        self.assertEqual(matrix[0, names.index("history_count")], 0)
        self.assertEqual(matrix[2, names.index("history_count")], 2)
        self.assertAlmostEqual(float(matrix[2, names.index("hours_since_previous")]), 1.0, places=4)


class ExportTests(unittest.TestCase):
    def setUp(self) -> None:
        torch.manual_seed(7)
        self.model = AccountTransformer(TransformerConfig()).eval()
        self.bundle = build_serving_bundle(self.model, ServingPolicy(
            model_version="test", calibration={"a": 1.0, "b": -2.0}, review_threshold=0.5, block_threshold=0.9,
            reference_token=[0.0] * FEATURE_COUNT, eligibility={}, evaluation_summary={}, limitations=[]))

    def test_numpy_reference_matches_torch(self) -> None:
        rng = np.random.default_rng(3)
        features = rng.normal(size=(6, SEQUENCE_LENGTH, FEATURE_COUNT))
        mask = np.ones((6, SEQUENCE_LENGTH), dtype=bool)
        mask[:3, :20] = False
        with torch.no_grad():
            expected = self.model(torch.tensor(features, dtype=torch.float32), torch.tensor(mask)).double().numpy()
        actual = numpy_forward(bundle_weight_arrays(self.bundle), TransformerConfig(), features, mask)
        np.testing.assert_allclose(actual, expected, atol=1e-4)

    def test_padding_does_not_change_output(self) -> None:
        rng = np.random.default_rng(4)
        features = rng.normal(size=(1, SEQUENCE_LENGTH, FEATURE_COUNT))
        mask = np.ones((1, SEQUENCE_LENGTH), dtype=bool)
        mask[:, :10] = False
        changed = features.copy()
        changed[:, :10] = 99.0
        weights = bundle_weight_arrays(self.bundle)
        self.assertAlmostEqual(float(numpy_forward(weights, TransformerConfig(), features, mask)[0]),
                               float(numpy_forward(weights, TransformerConfig(), changed, mask)[0]), places=10)

    def test_weights_hash_is_stable_and_sensitive(self) -> None:
        weights = [(w["name"], w["shape"], w["values"]) for w in self.bundle["weights"]]
        self.assertEqual(canonical_weights_sha256(self.bundle["config"], weights), self.bundle["weightsSha256"])
        weights[0][2][0] += 1e-9
        self.assertNotEqual(canonical_weights_sha256(self.bundle["config"], weights), self.bundle["weightsSha256"])

    def test_bundle_is_json_round_trippable_and_fixtures_build(self) -> None:
        restored = json.loads(json.dumps(self.bundle))
        np.testing.assert_array_equal(bundle_weight_arrays(restored)["head.weight"], bundle_weight_arrays(self.bundle)["head.weight"])
        fixtures = build_parity_fixtures(restored)
        self.assertGreaterEqual(len(fixtures["cases"]), 5)
        for case in fixtures["cases"]:
            self.assertEqual(len(case["features"]), SEQUENCE_LENGTH)
            self.assertTrue(np.isfinite(case["logit"]))


class SelectionTests(unittest.TestCase):
    def test_f1_threshold_prefers_best_f1(self) -> None:
        labels = np.array([0, 0, 1, 1, 0, 1])
        scores = np.array([0.1, 0.2, 0.8, 0.9, 0.85, 0.3])
        self.assertAlmostEqual(select_f1_threshold(labels, scores), 0.3)  # F1 0.857 at 0.3 vs 0.667 at 0.8

    def test_precision_threshold_or_none(self) -> None:
        labels = np.array([1, 1, 0, 1, 0])
        scores = np.array([0.9, 0.8, 0.7, 0.6, 0.5])
        self.assertAlmostEqual(select_precision_threshold(labels, scores, 0.9), 0.8)
        self.assertIsNone(select_precision_threshold(np.array([0, 1]), np.array([0.9, 0.1]), 0.99))

    def test_platt_and_calibration_report(self) -> None:
        rng = np.random.default_rng(0)
        logits = rng.normal(size=4000)
        labels = (rng.random(4000) < 1 / (1 + np.exp(-(2 * logits - 1)))).astype(int)
        calibration = fit_platt(labels, logits)
        self.assertAlmostEqual(calibration["a"], 2.0, delta=0.3)
        report = calibration_report(labels, apply_platt(calibration, logits))
        self.assertLess(report["expected_calibration_error_equal_mass_10"], 0.05)

    def test_account_bootstrap_shapes(self) -> None:
        rng = np.random.default_rng(1)
        labels = np.r_[np.ones(20, dtype=int), np.zeros(180, dtype=int)]
        accounts = rng.integers(0, 15, 200)
        good, bad = labels + rng.normal(0, 0.3, 200), rng.normal(size=200)
        result = account_bootstrap(labels, accounts, {"a": [good], "b": [bad]}, [("a", "b")], 50, 0)
        self.assertGreater(result["comparisons"]["a - b"]["mean"], 0)


class SparkovIntakeTests(unittest.TestCase):
    def _write(self, directory: Path, name: str, rows: list[dict[str, object]]) -> None:
        pd.DataFrame(rows).to_csv(directory / name)

    def _row(self, time: str, card: str, category: str, amount: float, fraud: int, number: str) -> dict[str, object]:
        return {"trans_date_trans_time": time, "cc_num": card, "merchant": "m", "category": category, "amt": amount,
                "first": "x", "city": "y", "is_fraud": fraud, "trans_num": number}

    def test_loads_splits_and_maps_channels(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self._write(directory, "fraudTrain.csv", [
                self._row("2019-05-01 10:00:00", "111", "grocery_pos", 10.0, 0, "a"),
                self._row("2020-05-01 10:00:00", "111", "shopping_net", 900.0, 1, "b"),
                self._row("2020-05-02 10:00:00", "222", "travel", 30.0, 0, "c"),
            ])
            self._write(directory, "fraudTest.csv", [self._row("2020-07-01 01:00:00", "111", "misc_net", 5.0, 0, "d")])
            data = load_sparkov(directory)
        self.assertEqual(data.intake["splits"]["train"]["rows"], 1)
        self.assertEqual(data.intake["splits"]["validation"]["rows"], 2)
        self.assertEqual(data.intake["splits"]["test"]["rows"], 1)
        self.assertEqual(data.intake["channel_counts"], {"pos": 1, "web": 2, "unknown": 1})
        test_row = data.rows("test")[0]
        self.assertEqual(int(data.table.history_end[test_row] - data.table.history_start[test_row]), 2)

    def test_rejects_overlapping_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self._write(directory, "fraudTrain.csv", [self._row("2020-08-01 10:00:00", "1", "a_pos", 1.0, 0, "a")])
            self._write(directory, "fraudTest.csv", [self._row("2020-07-01 10:00:00", "1", "a_pos", 1.0, 0, "b")])
            with self.assertRaises(SparkovIntakeError):
                load_sparkov(directory)


if __name__ == "__main__":
    unittest.main()


class ExperimentDryRunTests(unittest.TestCase):
    """Runs the full experiment pipeline on a small constructed dataset (not Sparkov rows)."""

    def test_end_to_end_on_constructed_data(self) -> None:
        from layernet_ml import sparkov_experiment as experiment

        rng = np.random.default_rng(11)
        categories = ["grocery_pos", "shopping_net", "travel", "misc_net", "gas_pos"]

        def rows(start: datetime, end: datetime, count: int, prefix: str) -> list[dict[str, object]]:
            out = []
            span = (end - start).total_seconds()
            for i in range(count):
                moment = start + timedelta(seconds=float(rng.uniform(0, span)))
                fraud = int(rng.random() < 0.05)
                amount = float(rng.lognormal(6 if fraud else 3.5, 0.6))
                out.append({"trans_date_trans_time": moment.strftime("%Y-%m-%d %H:%M:%S"), "cc_num": str(rng.integers(0, 40)),
                            "category": categories[int(rng.integers(0, 5))], "amt": round(amount, 2), "is_fraud": fraud,
                            "trans_num": f"{prefix}{i}"})
            return out

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data_dir = root / "data"
            data_dir.mkdir()
            pd.DataFrame(rows(datetime(2019, 1, 1), datetime(2020, 6, 1), 2400, "a")).to_csv(data_dir / "fraudTrain.csv")
            pd.DataFrame(rows(datetime(2020, 6, 2), datetime(2020, 12, 31), 900, "b")).to_csv(data_dir / "fraudTest.csv")
            prereg, config = root / "prereg.md", root / "config.json"
            prereg.write_text("dry run", encoding="utf-8")
            config.write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):  # a configuration that differs from the code is refused
                experiment.run_experiment(data_dir, root / "out", prereg_path=prereg, config_path=config, bundle_dir=root / "bundle")
            self.assertFalse((root / "out").exists())
            original = (experiment.EPOCHS, experiment.BOOTSTRAP_RESAMPLES)
            experiment.EPOCHS, experiment.BOOTSTRAP_RESAMPLES = 1, 20
            config.write_text(json.dumps(experiment.frozen_configuration()), encoding="utf-8")
            try:
                manifest = experiment.run_experiment(data_dir, root / "out", prereg_path=prereg, config_path=config, bundle_dir=root / "bundle")
            finally:
                experiment.EPOCHS, experiment.BOOTSTRAP_RESAMPLES = original
            self.assertEqual(manifest["status"], "COMPLETE")
            events = [e["event"] for e in manifest["events"]]
            self.assertLess(events.index("selection frozen"), events.index("test partition scored"))
            bundle = json.loads((root / "bundle" / "model.json").read_text(encoding="utf-8"))
            self.assertEqual(bundle["weightsSha256"], manifest["serving_bundle"]["weights_sha256"])
            self.assertTrue((root / "bundle" / "parity-fixtures.json").is_file())
            from layernet_ml.sparkov_report import render
            report = render(json.loads((root / "out" / "manifest.json").read_text(encoding="utf-8")))
            self.assertIn("transformer - xgboost_history", report)
            self.assertIn(manifest["serving_bundle"]["weights_sha256"], report)
            config.write_text(json.dumps(experiment.frozen_configuration()), encoding="utf-8")
            with self.assertRaises(FileExistsError):
                experiment.run_experiment(data_dir, root / "out", prereg_path=prereg, config_path=config, bundle_dir=root / "bundle")


class CommittedConfigurationTest(unittest.TestCase):
    def test_committed_configuration_matches_the_code(self) -> None:
        from layernet_ml import sparkov_experiment as experiment
        path = Path(__file__).resolve().parents[1] / "reports" / "sparkov-account-transformer-config-v1.json"
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), experiment.frozen_configuration())

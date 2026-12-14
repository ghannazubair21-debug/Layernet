"""Unit tests for the pure helpers of the preregistered Sparkov FYP evaluation (no data or artifacts needed)."""
from __future__ import annotations

import itertools
import json
import math
import unittest
from pathlib import Path

import numpy as np

from layernet_ml.sparkov_fyp_evaluation import (
    PLAYERS,
    RULES_BLOBS,
    cluster_bootstrap_mean,
    confusion_at,
    curve_areas,
    expected_random_areas,
    frozen_configuration,
    importance_orders,
    operating_point,
    shapley_from_coalitions,
)

ROOT = Path(__file__).resolve().parents[2]


def additive_game(weights: np.ndarray, base: float = 0.0) -> np.ndarray:
    n = weights.size
    return np.array([[base + sum(weights[i] for i in range(n) if bits & (1 << i)) for bits in range(1 << n)]])


class OperatingPointTests(unittest.TestCase):
    def test_confusion_and_rates(self) -> None:
        labels = np.array([1, 1, 0, 0, 0, 0, 0, 0, 0, 1])
        scores = np.array([0.9, 0.2, 0.8, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.7])
        counts = confusion_at(labels, scores, 0.5)
        self.assertEqual(counts, {"tp": 2, "fp": 1, "fn": 1, "tn": 6})
        point = operating_point(counts)
        self.assertAlmostEqual(point["false_positive_rate"], 1 / 7)
        self.assertAlmostEqual(point["alerts_per_1000"], 300.0)
        self.assertAlmostEqual(point["precision"], 2 / 3)
        self.assertAlmostEqual(point["recall"], 2 / 3)
        self.assertAlmostEqual(point["prevalence"], 0.3)

    def test_threshold_is_inclusive(self) -> None:
        self.assertEqual(confusion_at(np.array([1]), np.array([0.5]), 0.5)["tp"], 1)


class ShapleyTests(unittest.TestCase):
    def test_additive_game_recovers_weights(self) -> None:
        weights = np.array([0.5, -1.0, 2.0, 0.0, 0.25])
        np.testing.assert_allclose(shapley_from_coalitions(additive_game(weights, 3.0))[0], weights, atol=1e-12)

    def test_efficiency_with_interactions(self) -> None:
        rng = np.random.default_rng(0)
        values = rng.normal(size=(4, 32))
        shapley = shapley_from_coalitions(values)
        np.testing.assert_allclose(shapley.sum(axis=1), values[:, 31] - values[:, 0], atol=1e-12)

    def test_rejects_non_power_of_two(self) -> None:
        with self.assertRaises(ValueError):
            shapley_from_coalitions(np.zeros((1, 6)))


class CurveTests(unittest.TestCase):
    def test_deletion_and_insertion_of_additive_game(self) -> None:
        weights = np.array([4.0, 0.0, 0.0, 0.0, 1.0])
        values = additive_game(weights)
        deletion, insertion = curve_areas(values, np.array([[0, 4, 1, 2, 3]]))
        # deletion curve 5,1,0,0,0,0 ; insertion curve 0,4,5,5,5,5 ; trapezoid mean over 5 steps
        self.assertAlmostEqual(deletion[0], ((5 + 1) + (1 + 0) + 0 + 0 + 0) / 10)
        self.assertAlmostEqual(insertion[0], ((0 + 4) + (4 + 5) + 10 + 10 + 10) / 10)

    def test_shapley_order_never_worse_than_expected_random_for_additive_game(self) -> None:
        rng = np.random.default_rng(1)
        values = np.vstack([additive_game(rng.normal(size=5))[0] for _ in range(20)])
        orders = importance_orders(shapley_from_coalitions(values))
        deletion, insertion = curve_areas(values, orders)
        expected_deletion, expected_insertion = expected_random_areas(values, 5)
        self.assertTrue(np.all(deletion <= expected_deletion + 1e-12))
        self.assertTrue(np.all(insertion >= expected_insertion - 1e-12))

    def test_expected_random_is_mean_over_all_orders(self) -> None:
        rng = np.random.default_rng(2)
        values = rng.normal(size=(3, 32))
        manual = np.mean([curve_areas(values, np.tile(p, (3, 1)))[0] for p in itertools.permutations(range(5))], axis=0)
        np.testing.assert_allclose(expected_random_areas(values, 5)[0], manual, atol=1e-12)

    def test_ties_keep_player_order(self) -> None:
        self.assertEqual(importance_orders(np.zeros((1, 5)))[0].tolist(), [0, 1, 2, 3, 4])


class BootstrapTests(unittest.TestCase):
    def test_constant_values_give_degenerate_interval(self) -> None:
        result = cluster_bootstrap_mean(np.full(10, 2.0), np.arange(10) % 3, 50, 7)
        self.assertEqual(result["percentile_95_interval"], [2.0, 2.0])
        self.assertFalse(result["interval_includes_zero"])

    def test_deterministic_for_seed(self) -> None:
        values = np.random.default_rng(3).normal(size=100)
        clusters = np.arange(100) % 17
        self.assertEqual(cluster_bootstrap_mean(values, clusters, 40, 11), cluster_bootstrap_mean(values, clusters, 40, 11))


class ConfigurationTests(unittest.TestCase):
    def test_config_file_equals_frozen_configuration(self) -> None:
        path = ROOT / "ml" / "reports" / "sparkov-fyp-evaluation-config-v1.json"
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), frozen_configuration())

    def test_players_match_serving_explanation(self) -> None:
        self.assertEqual(PLAYERS, ("amount", "time_of_day", "day_of_week", "channel", "history"))
        explain = (ROOT / "lib" / "ml" / "explain.ts").read_text(encoding="utf-8")
        self.assertIn('PLAYERS: readonly Player[] = ["amount", "time_of_day", "day_of_week", "channel", "history"]', explain)

    def test_rules_blobs_are_pinned_to_three_files(self) -> None:
        self.assertEqual(sorted(RULES_BLOBS), ["lib/currency.ts", "lib/fraudAnalysis.ts", "lib/riskBands.ts"])
        self.assertTrue(all(len(blob) == 40 for blob in RULES_BLOBS.values()))
        self.assertFalse((ROOT / "lib" / "fraudAnalysis.ts").exists(), "the retired rules engine must not be restored to the application")


if __name__ == "__main__":
    unittest.main()

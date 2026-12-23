from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from layernet_ml.account_sequence import gather_batch
from layernet_ml.handbook_data import START, check_simulation, load_handbook, simulate
from layernet_ml.handbook_experiment import by_scenario, score_live_model


class HandbookTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.frame = simulate(5, customers=150, terminals=400, radius=15.0)
        cls.data, cls.scenario = load_handbook(cls.frame)

    def test_same_seed_gives_the_same_data(self) -> None:
        self.assertTrue(self.frame.equals(simulate(5, customers=150, terminals=400, radius=15.0)))
        self.assertFalse(self.frame.equals(simulate(6, customers=150, terminals=400, radius=15.0)))

    def test_fraud_rules(self) -> None:
        frame = self.frame
        self.assertTrue((frame.loc[frame["scenario"].isin([0]), "amount"] <= 220).all())
        self.assertTrue((frame.loc[frame["scenario"] == 1, "amount"] > 220).all())
        for kind in (2, 3):
            self.assertGreater((frame["scenario"] == kind).sum(), 100)
        customer = frame.groupby("customer")["amount"].transform("median")
        ratio = frame["amount"] / customer
        self.assertGreater(ratio[frame["scenario"] == 3].median(), 3)
        self.assertLess(ratio[frame["scenario"] == 2].median(), 1.5)

    def test_split_is_chronological_and_history_is_earlier(self) -> None:
        table, data = self.data.table, self.data
        last = [table.seconds[data.rows(n)].max() for n in ("train", "validation")]
        first = [table.seconds[data.rows(n)].min() for n in ("validation", "test")]
        self.assertLess(last[0], first[0])
        self.assertLess(last[1], first[1])
        rows = np.flatnonzero(table.history_end > table.history_start)
        self.assertTrue((table.seconds[table.history_end[rows] - 1] < table.seconds[rows]).all())
        self.assertTrue((table.account_codes[table.history_start[rows]] == table.account_codes[rows]).all())

    def test_clock_features_match_the_calendar(self) -> None:
        import pandas as pd
        moment = pd.to_datetime(self.data.table.seconds[:500], unit="s")
        np.testing.assert_array_equal(self.data.table.weekday[:500], moment.weekday)
        np.testing.assert_allclose(self.data.table.hour[:500], moment.hour + moment.minute / 60)
        self.assertEqual(START.day_name(), "Sunday")

    def test_channel_is_always_unknown_and_labels_are_not_features(self) -> None:
        features, _ = gather_batch(self.data.table, np.arange(300))
        self.assertEqual(float(features[:, :, 5:7].sum()), 0.0)
        self.assertEqual(features.shape[-1], 10)

    def test_a_different_design_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            check_simulation(self.data.intake["all"])

    def test_live_model_and_scenario_table(self) -> None:
        rows = np.arange(0, len(self.data.labels), 40)
        root = Path(__file__).parents[2] / "models/account-transformer"
        version, scores, threshold = score_live_model(root, self.data.table, rows)
        self.assertIn("sparkov-account-transformer-v1", version)
        self.assertTrue(((scores >= 0) & (scores <= 1)).all() and 0 < threshold < 1)
        kinds = np.array([0, 0, 3, 3, 1, 2])
        table = by_scenario(np.array([0.1, 0.2, 0.9, 0.0, 0.8, 0.15]), kinds, 0.5)
        self.assertEqual((table["scenario_3"]["recall"], table["scenario_1"]["average_precision"]), (0.5, 1.0))


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np
import scipy.stats
import torch
from sklearn.metrics import average_precision_score

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from layernet_ml.paysim_open_questions import DayBlockAP, attention_forward, mean_interval, welch_interval
from layernet_ml.paysim_temporal import PaySimTemporalTransformer


class OpenQuestionTests(unittest.TestCase):
    def test_day_block_average_precision_matches_repeated_rows_with_ties(self) -> None:
        rng = np.random.default_rng(1)
        labels, day = (rng.random(3000) < 0.05).astype(int), rng.integers(0, 6, 3000)
        scores = np.round(rng.normal(size=3000) + labels, 1)
        curve = DayBlockAP(labels, scores, day, 6)
        for weights in (np.ones(6, dtype=int), np.array([0, 2, 1, 0, 3, 0])):
            repeat = weights[day]
            expected = average_precision_score(np.repeat(labels, repeat), np.repeat(scores, repeat))
            self.assertAlmostEqual(curve(weights), expected, places=12)

    def test_attention_forward_reproduces_the_model(self) -> None:
        torch.manual_seed(3)
        model = PaySimTemporalTransformer().eval()
        tokens, mask = torch.randn(40, 18, 7), torch.zeros(40, 18, dtype=torch.bool)
        for row in range(40):
            mask[row, : row % 18] = True
        with torch.no_grad():
            logits, attention = attention_forward(model, tokens, mask)
            torch.testing.assert_close(logits, model(tokens, mask), atol=1e-5, rtol=0)
        torch.testing.assert_close(attention.sum(-1), torch.ones(40, 2))
        self.assertEqual(float(attention.masked_select(mask[:, None, :].expand_as(attention)).abs().sum()), 0.0)

    def test_intervals_match_scipy(self) -> None:
        a, b = [0.146, 0.1459, 0.1458], [0.08, 0.04, 0.11, 0.09]
        expected = scipy.stats.ttest_ind(a, b, equal_var=False).confidence_interval(0.975)
        np.testing.assert_allclose(welch_interval(a, b)["interval"], [expected.low, expected.high])
        expected = scipy.stats.ttest_1samp(b, 0).confidence_interval(0.975)
        np.testing.assert_allclose(mean_interval(b)["interval"], [expected.low, expected.high])


if __name__ == "__main__":
    unittest.main()

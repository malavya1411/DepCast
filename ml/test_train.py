"""Unit tests for ml/train.py: feature guards, disjoint splits, tie-safe precision@top10%, bootstrap."""
import unittest
import numpy as np
import pandas as pd

import train


class TestTrain(unittest.TestCase):
    def test_feature_lists_exclude_forbidden_columns(self):
        for cols in (train.FEATURES_NO_DOWNLOADS, train.FEATURES_WITH_DOWNLOADS):
            self.assertTrue(train.validate_feature_list(cols))
            for forbidden in ("went_quiet", "package", "publisher", "cutoff"):
                self.assertNotIn(forbidden, cols)

    def test_validate_feature_list_rejects_forbidden_columns(self):
        for forbidden in ("went_quiet", "package", "publisher", "cutoff"):
            with self.assertRaises(ValueError):
                train.validate_feature_list(train.FEATURES_NO_DOWNLOADS + [forbidden])

    def test_split_by_cutoff_disjoint(self):
        df = pd.DataFrame({
            "package": ["a", "b", "c", "d"],
            "cutoff": ["2020-01-01", "2021-01-01", "2022-01-01", "2024-01-01"],
            "went_quiet": [0, 1, 0, 1],
        })
        tr, va, te = train.split_by_cutoff(df)
        self.assertEqual(len(tr), 2)
        self.assertEqual(len(va), 1)
        self.assertEqual(len(te), 1)
        self.assertFalse(set(tr["cutoff"]).intersection(va["cutoff"]))
        self.assertFalse(set(tr["cutoff"]).intersection(te["cutoff"]))
        self.assertFalse(set(va["cutoff"]).intersection(te["cutoff"]))

    def test_precision_at_top_k_no_ties(self):
        y = np.array([1, 1, 0, 0, 0, 0, 0, 0, 0, 0])
        s = np.array([0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0])
        # k = 2 (20%)
        self.assertAlmostEqual(train.precision_at_top_k(y, s, 0.20), 1.0)

    def test_precision_at_top_k_expected_across_ties_and_order_invariant(self):
        # 10 items, k=2 (20%): 1 item strictly above (pos=1), 4 items tied at 0.5 (pos=2 of 4 -> 0.5 rate)
        # Expected precision@2 = (1 + 1 * 0.5) / 2 = 0.75
        y = np.array([1, 1, 1, 0, 0, 0, 0, 0, 0, 0])
        s = np.array([0.9, 0.5, 0.5, 0.5, 0.5, 0.1, 0.1, 0.1, 0.1, 0.1])
        expected = 0.75
        self.assertAlmostEqual(train.precision_at_top_k(y, s, 0.20), expected)

        rng = np.random.default_rng(123)
        for _ in range(50):
            perm = rng.permutation(len(y))
            self.assertAlmostEqual(train.precision_at_top_k(y[perm], s[perm], 0.20), expected)

    def test_precision_at_top_k_all_tied_equals_base_rate(self):
        y = np.array([1, 0, 1, 0, 1, 0, 0, 0, 0, 0])
        s = np.zeros(10)
        self.assertAlmostEqual(train.precision_at_top_k(y, s, 0.20), y.mean())

    def test_bootstrap_diff_ci_deterministic_and_grouped(self):
        df = pd.DataFrame({
            "package": ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"],
            "went_quiet": [1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
        })
        ms = np.array([0.9, 0.85, 0.8, 0.75, 0.7, 0.3, 0.25, 0.2, 0.15, 0.1])
        bs = np.array([0.5] * 10)
        ci1 = train.bootstrap_diff_ci(df, ms, bs, n_boot=200, seed=42)
        ci2 = train.bootstrap_diff_ci(df, ms, bs, n_boot=200, seed=42)
        self.assertEqual(ci1, ci2)
        self.assertEqual(ci1["unique_packages"], 10)
        self.assertGreater(ci1["pr_auc_diff"]["mean"], 0)


if __name__ == "__main__":
    unittest.main()

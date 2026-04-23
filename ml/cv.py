"""
Purged K-Fold cross-validation with embargo.

Implements the AFML (Lopez de Prado, 2018, Chapter 7) cross-validation scheme
for financial ML: when the label of sample i depends on price action in
[t0[i], t1[i]], a standard K-fold split leaks information because the training
set may contain samples whose label horizons overlap with the test set.

Purging: drop from the train set any sample whose label window [t0, t1]
overlaps the test set's time range.

Embargo: drop additional samples immediately AFTER the test set — accounts
for serial correlation / market-reaction lag that survives the label window.

Usage:
    from cv import PurgedKFold
    cv = PurgedKFold(n_splits=4, embargo_pct=0.01)
    for train_idx, test_idx in cv.split(X, t0=entry_ts, t1=exit_ts):
        ...
"""
from __future__ import annotations

from typing import Iterator

import numpy as np
import pandas as pd


class PurgedKFold:
    """Time-ordered K-fold with label-overlap purging and post-test embargo.

    Parameters
    ----------
    n_splits : int
        Number of contiguous test folds. Test folds are chronological, non-
        overlapping, and cover the full range.
    embargo_pct : float
        Fraction of total samples to embargo AFTER each test fold. Default
        0.01 (1%). Set to 0 to disable.

    Notes
    -----
    - Assumes samples are time-ordered (increasing t0). The caller is
      responsible for sorting.
    - t0 and t1 may be pandas datetimes, ints (ms), or floats. They are
      compared elementwise.
    - Purging: a training sample i is dropped if [t0[i], t1[i]] intersects
      [test_t0_min, test_t1_max].
    """

    def __init__(self, n_splits: int = 4, embargo_pct: float = 0.01) -> None:
        if n_splits < 2:
            raise ValueError("n_splits must be >= 2")
        if embargo_pct < 0 or embargo_pct >= 1:
            raise ValueError("embargo_pct must be in [0, 1)")
        self.n_splits = n_splits
        self.embargo_pct = embargo_pct

    def split(
        self,
        X: np.ndarray | pd.DataFrame,
        t0: np.ndarray | pd.Series,
        t1: np.ndarray | pd.Series,
    ) -> Iterator[tuple[np.ndarray, np.ndarray]]:
        """Yield (train_idx, test_idx) pairs.

        Parameters
        ----------
        X : array-like, shape (n,)
            Data (only its length is used here).
        t0 : array-like, shape (n,)
            Start time of each sample's label window. Same unit/type as t1.
        t1 : array-like, shape (n,)
            End time of each sample's label window (inclusive).
        """
        n = len(X)
        t0_arr = np.asarray(t0)
        t1_arr = np.asarray(t1)
        if len(t0_arr) != n or len(t1_arr) != n:
            raise ValueError("t0 and t1 must match X length")

        embargo = int(n * self.embargo_pct)

        # Contiguous test folds over positional indices
        test_starts = np.linspace(0, n, self.n_splits + 1, dtype=int)

        for fold in range(self.n_splits):
            test_lo = test_starts[fold]
            test_hi = test_starts[fold + 1]  # exclusive
            if test_hi <= test_lo:
                continue

            test_idx = np.arange(test_lo, test_hi)
            # Time range that the test labels occupy
            test_t0_min = t0_arr[test_idx].min()
            test_t1_max = t1_arr[test_idx].max()

            # Candidate train indices = everything outside [test_lo, test_hi)
            train_mask = np.ones(n, dtype=bool)
            train_mask[test_lo:test_hi] = False

            # PURGE: drop training samples whose label window [t0, t1] overlaps
            # the test fold's time range [test_t0_min, test_t1_max]
            # Overlap if NOT (t1[i] < test_t0_min OR t0[i] > test_t1_max)
            overlaps_test = ~((t1_arr < test_t0_min) | (t0_arr > test_t1_max))
            train_mask &= ~overlaps_test
            # But keep the test fold excluded (already is)

            # EMBARGO (symmetric): drop samples in both [test_lo-embargo, test_lo)
            # AND [test_hi, test_hi+embargo). AFML (Lopez de Prado, Ch. 7)
            # recommends symmetric embargo to account for serial correlation
            # that survives the label window on both sides of the test fold.
            # The purge step handles label-horizon leakage, but features can
            # still be serially correlated beyond the label window itself
            # (e.g. volatility regimes that persist for days).
            if embargo > 0:
                emb_lo = max(0, test_lo - embargo)
                emb_hi = min(n, test_hi + embargo)
                train_mask[emb_lo:test_lo] = False    # pre-test embargo
                train_mask[test_hi:emb_hi] = False    # post-test embargo

            train_idx = np.flatnonzero(train_mask)
            yield train_idx, test_idx

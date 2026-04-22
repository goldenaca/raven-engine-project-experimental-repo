"""
Sample weights for financial ML, AFML Chapter 4 (Lopez de Prado, 2018).

When labels are derived from trades that span multiple bars, consecutive
samples have highly overlapping label windows. Treating each with weight 1
during training over-counts the information content of high-activity periods
and biases the model toward them.

This module implements `compute_uniqueness_weights(t0, t1)`:

1. For each bar `t`, count how many sample label-windows contain it
   (concurrency[t]).
2. For each sample i, weight = mean(1 / concurrency[t]) over its lifespan.

Samples that live alone get weight ≈ 1. Samples that fully overlap with k-1
others all get weight ≈ 1/k. Weights are normalized to sum to n (keeps the
effective sample size for LR regularization tuning).

See tests/test_weights.py for edge-case coverage.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def compute_uniqueness_weights(
    t0: np.ndarray | pd.Series,
    t1: np.ndarray | pd.Series,
) -> np.ndarray:
    """Return AFML average-uniqueness weights for labels with overlapping
    windows.

    Parameters
    ----------
    t0 : array-like, shape (n,)
        Start position (bar index or integer timestamp) of each sample's label.
    t1 : array-like, shape (n,)
        End position (inclusive) of each sample's label window.

    Returns
    -------
    weights : np.ndarray, shape (n,)
        Normalized so that weights.sum() == n (i.e. mean 1.0). A sample with
        no overlaps gets weight 1.0.

    Notes
    -----
    - t0/t1 are expected to be **positional indices** on a shared bar axis.
      If you have raw timestamps, convert them first (map each unique ts to
      a bar index).
    - Complexity: O(n + T) where T = max(t1) - min(t0). We use a cumulative-
      increment counter to avoid an O(n × horizon) double loop.
    """
    t0_arr = np.asarray(t0, dtype=np.int64)
    t1_arr = np.asarray(t1, dtype=np.int64)
    n = len(t0_arr)
    if n == 0:
        return np.array([], dtype=np.float64)
    if len(t1_arr) != n:
        raise ValueError("t0 and t1 must have the same length")
    if (t1_arr < t0_arr).any():
        raise ValueError("t1 must be >= t0 for every sample")

    # Normalize to 0-based bar axis
    axis_min = int(t0_arr.min())
    axis_max = int(t1_arr.max())
    T = axis_max - axis_min + 1

    # Build concurrency[bar] via difference-array trick:
    # increment at t0, decrement at t1+1, then cumulative sum.
    diff = np.zeros(T + 1, dtype=np.int64)
    start = t0_arr - axis_min
    end = t1_arr - axis_min + 1  # exclusive
    np.add.at(diff, start, 1)
    np.add.at(diff, end, -1)
    concurrency = np.cumsum(diff[:T])  # length T

    # Inverse concurrency per bar (safe: concurrency >= 1 where samples live)
    inv_conc = np.where(concurrency > 0, 1.0 / np.maximum(concurrency, 1), 0.0)

    # Per-sample average of inv_conc over [start, end)
    # Use cumsum for O(1) range-sum per sample.
    cum_inv = np.concatenate([[0.0], np.cumsum(inv_conc)])
    weights = np.empty(n, dtype=np.float64)
    for i in range(n):
        a, b = start[i], end[i]
        length = b - a
        weights[i] = (cum_inv[b] - cum_inv[a]) / max(length, 1)

    # Normalize to mean 1 (sum == n). This keeps LR regularization C
    # interpretable on the same scale as unweighted fits.
    total = weights.sum()
    if total > 0:
        weights *= n / total
    return weights

"""
Generate Python→TS parity fixtures for the ML feature extractor.

For N sample bars spread across the 6-year dataset:
  1. Build engine candles (4H or 2H) from 1H, take the LAST 130 before the bar.
  2. Compute the full 29-feature vector using the same pipeline as
     `train_model.py` (but restricted to those 130 candles — matching what
     production actually feeds to the backend at inference time).
  3. Serialize the 130 candles + daily cache + expected feature values to a
     JSON fixture.

The TS parity test in `backend/tests/python-parity.test.ts` reads the fixture
and asserts that `extractFeatures(candles, daily)` matches each expected value
within a tight tolerance.

Why 130 candles?  `INDICATOR_CANDLES_AMOUNT = 130` in backend/src/constants.ts —
that's what the live bot fetches per evaluation cycle. Feeding 130 candles to
the Python pipeline here reproduces the exact inference-time feature values
production would see, which is what we want to verify the TS code against.

Output: backend/tests/fixtures/python_parity.json

Usage:
    python generate_parity_fixtures.py [--n-samples 20]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent

from train_model import (
    FEATURE_NAMES,
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
)

INDICATOR_CANDLES_AMOUNT = 130
FIXTURE_OUT = REPO / "backend" / "tests" / "fixtures" / "python_parity.json"


def load_csv() -> pd.DataFrame:
    local_csv = ROOT / "data" / "btc_1h_6years.csv"
    df = pd.read_csv(local_csv)
    if "datetime" in df.columns:
        dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
        df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    return df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)


def _build_daily_lookup(df_daily_feat: pd.DataFrame) -> dict[str, dict[str, float]]:
    out: dict[str, dict[str, float]] = {}
    for _, row in df_daily_feat.iterrows():
        out[row["utc_day"]] = {
            "d_rsi": float(row["d_rsi"]) if not pd.isna(row["d_rsi"]) else float("nan"),
            "d_adx": float(row["d_adx"]) if not pd.isna(row["d_adx"]) else float("nan"),
            "d_bbw": float(row["d_bbw"]) if not pd.isna(row["d_bbw"]) else float("nan"),
            "d_atr_p": float(row["d_atr_p"]) if not pd.isna(row["d_atr_p"]) else float("nan"),
            "d_trend": float(row["d_trend"]) if not pd.isna(row["d_trend"]) else float("nan"),
        }
    return out


def _build_sample(
    df_1h: pd.DataFrame,
    hours: int,
    target_ts: int,
    daily_lookup: dict[str, dict[str, float]],
    engine: str,
) -> dict | None:
    """Build one parity sample for a specific engine timeframe at timestamp."""
    df_eng_full = build_candles(df_1h, hours)
    # Find the row in df_eng_full that matches target_ts (or the one just before)
    mask = df_eng_full["timestamp"] <= target_ts
    if not mask.any():
        return None
    end_idx = df_eng_full.index[mask].max()
    start_idx = end_idx - INDICATOR_CANDLES_AMOUNT + 1
    if start_idx < 0:
        return None
    window = df_eng_full.iloc[start_idx:end_idx + 1].reset_index(drop=True)
    assert len(window) == INDICATOR_CANDLES_AMOUNT, f"expected {INDICATOR_CANDLES_AMOUNT} candles, got {len(window)}"

    # Compute features on this 130-candle window only — matching production behavior
    # (backend fetches 130, never the full history).
    ind = compute_engine_indicators(window)
    # For daily features we need the daily history up to this bar; easier to pass
    # the precomputed lookup here than to rebuild it per sample.
    # Build a tiny daily_feat frame containing just the relevant days.
    utc_days = pd.to_datetime(window["timestamp"], unit="ms", utc=True).dt.floor("D").dt.strftime("%Y-%m-%d")
    daily_rows = []
    seen_days: set[str] = set()
    for d in utc_days:
        if d in seen_days or d not in daily_lookup:
            continue
        seen_days.add(d)
        daily_rows.append({"utc_day": d, **daily_lookup[d]})
    if not daily_rows:
        return None
    df_daily_small = pd.DataFrame(daily_rows)
    feat_frame = build_feature_matrix(window, ind, df_daily_small)

    # Feature values for the LAST bar (the one at target_ts)
    last = feat_frame.iloc[-1]
    features = {}
    for name in FEATURE_NAMES:
        v = last[name]
        if pd.isna(v):
            features[name] = None
        else:
            features[name] = float(v)

    # Daily values at the window's final day
    last_day = utc_days.iloc[-1]
    daily = daily_lookup.get(last_day)
    if daily is None:
        return None

    # Serialize the 130 candles in OHLCV format for TS consumption
    candles = [
        {
            "timestamp": int(row["timestamp"]),
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": float(row["volume"]),
        }
        for _, row in window.iterrows()
    ]

    return {
        "engine": engine,
        "target_ts": int(window["timestamp"].iloc[-1]),
        "target_datetime_utc": pd.Timestamp(int(window["timestamp"].iloc[-1]), unit="ms", tz="UTC").isoformat(),
        "candles": candles,
        "daily": {
            "d_rsi": daily["d_rsi"] if not np.isnan(daily["d_rsi"]) else None,
            "d_adx": daily["d_adx"] if not np.isnan(daily["d_adx"]) else None,
            "d_bbw": daily["d_bbw"] if not np.isnan(daily["d_bbw"]) else None,
            "d_atr_p": daily["d_atr_p"] if not np.isnan(daily["d_atr_p"]) else None,
            "d_trend": daily["d_trend"] if not np.isnan(daily["d_trend"]) else None,
        },
        "expected_features": features,
    }


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--n-samples", type=int, default=20, help="Number of sample bars per engine")
    args = p.parse_args()

    df_1h = load_csv()
    print(f"[fixtures] loaded {len(df_1h)} 1H candles")

    df_daily = build_candles(df_1h, 24)
    df_daily_feat = compute_daily_features(df_daily)
    daily_lookup = _build_daily_lookup(df_daily_feat)
    print(f"[fixtures] built daily lookup with {len(daily_lookup)} days")

    # Pick N sample timestamps spread across the last 4 years (skip warmup era)
    # Use the LONG engine's candles (4H) as the master timeline.
    df_4h = build_candles(df_1h, 4)
    # Skip first 130 bars (warmup) and last 5 bars (boundary)
    valid_start = 200
    valid_end = len(df_4h) - 5
    rng = np.random.default_rng(seed=42)
    long_sample_idx = rng.choice(range(valid_start, valid_end), size=args.n_samples, replace=False)
    long_ts = sorted([int(df_4h["timestamp"].iloc[i]) for i in long_sample_idx])

    df_2h = build_candles(df_1h, 2)
    valid_start_2h = 200
    valid_end_2h = len(df_2h) - 5
    short_sample_idx = rng.choice(range(valid_start_2h, valid_end_2h), size=args.n_samples, replace=False)
    short_ts = sorted([int(df_2h["timestamp"].iloc[i]) for i in short_sample_idx])

    samples: list[dict] = []
    for ts in long_ts:
        sample = _build_sample(df_1h, 4, ts, daily_lookup, "long")
        if sample is not None:
            samples.append(sample)
            print(f"  long  @ {sample['target_datetime_utc']}  close={sample['candles'][-1]['close']:.2f}")

    for ts in short_ts:
        sample = _build_sample(df_1h, 2, ts, daily_lookup, "short")
        if sample is not None:
            samples.append(sample)
            print(f"  short @ {sample['target_datetime_utc']}  close={sample['candles'][-1]['close']:.2f}")

    FIXTURE_OUT.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE_OUT.write_text(json.dumps({
        "description": "Python-TS parity fixtures: 130-candle windows, expected feature values",
        "n_long": sum(1 for s in samples if s["engine"] == "long"),
        "n_short": sum(1 for s in samples if s["engine"] == "short"),
        "indicator_candles_amount": INDICATOR_CANDLES_AMOUNT,
        "feature_names": FEATURE_NAMES,
        "samples": samples,
    }, indent=2))
    print(f"[fixtures] {len(samples)} samples -> {FIXTURE_OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

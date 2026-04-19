"""
Download real BTCUSDT perpetual futures 1H klines from Binance (public endpoint,
no auth). ALWAYS uses real production Binance (fapi.binance.com), regardless
of the backend `.env` TESTNET flag — training must never see demo/synthetic
prices.

Writes `ml/data/btc_1h_binance_real.csv` with the same column layout as
`btc_1h_6years.csv` for drop-in compatibility with `train_model.py`.

If `btc_1h_6years.csv` exists, runs a bar-by-bar diff to quantify how well
they match.

Usage:
    python download_data.py                        # download + compare
    python download_data.py --start 2020-04-04     # custom start date
    python download_data.py --only-compare         # skip download, diff only
"""
from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import ccxt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)

OUTPUT_CSV = DATA_DIR / "btc_1h_binance_real.csv"
REFERENCE_CSV = DATA_DIR / "btc_1h_6years.csv"

SYMBOL = "BTC/USDT"
TIMEFRAME = "1h"
DEFAULT_START = "2020-04-04T22:00:00Z"  # matches first bar of the curated CSV


def make_real_binance_client() -> ccxt.binance:
    """Create a ccxt Binance client hitting REAL production futures (fapi.binance.com).
    Explicitly does NOT call enableDemoTrading — demo returns synthetic OHLCV
    data that is useless for training.
    """
    client = ccxt.binance({
        "options": {"defaultType": "future"},
        "enableRateLimit": True,
        # No apiKey/secret — klines endpoint is public.
    })
    # Explicitly confirm we're NOT in demo mode. If demo were enabled here we'd
    # be silently training on garbage again. Sanity assertion:
    demo_url = getattr(client, "urls", {}).get("api", {})
    if isinstance(demo_url, dict) and any("demo" in str(v).lower() for v in demo_url.values()):
        raise RuntimeError("ccxt client appears to be in demo mode; aborting to avoid synthetic data")
    return client


def fetch_paginated(client: ccxt.binance, symbol: str, timeframe: str, since_ms: int) -> pd.DataFrame:
    now_ms = int(time.time() * 1000)
    rows: list[list[float]] = []
    cursor = since_ms
    batch_count = 0
    print(f"[download] Source: fapi.binance.com (real production, NO demo)")
    print(f"[download] From: {datetime.fromtimestamp(since_ms/1000, tz=timezone.utc)}")

    while cursor < now_ms:
        batch = client.fetch_ohlcv(symbol, timeframe, since=cursor, limit=1500)
        if not batch:
            break
        rows.extend(batch)
        last_ts = batch[-1][0]
        cursor = last_ts + 1
        batch_count += 1
        time.sleep(client.rateLimit / 1000)
        if batch_count % 5 == 0:
            last_dt = datetime.fromtimestamp(last_ts / 1000, tz=timezone.utc)
            print(f"[download]  fetched {len(rows)} bars (up to {last_dt})")

    df = pd.DataFrame(rows, columns=["timestamp", "open", "high", "low", "close", "volume"])
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    # Add a human-readable `datetime` column so the CSV matches btc_1h_6years.csv layout.
    df["datetime"] = pd.to_datetime(df["timestamp"], unit="ms", utc=True).dt.strftime("%Y-%m-%d %H:%M:%S")
    df = df[["datetime", "open", "high", "low", "close", "volume"]]
    return df


def compare(new_csv: Path, ref_csv: Path) -> None:
    if not ref_csv.exists():
        print(f"[compare] No reference at {ref_csv} — skipping diff")
        return

    a = pd.read_csv(new_csv)
    b = pd.read_csv(ref_csv)

    # Normalize to timestamp-ms for join
    def to_ts(df: pd.DataFrame) -> pd.DataFrame:
        dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
        df = df.copy()
        df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
        return df

    a = to_ts(a)
    b = to_ts(b)

    print()
    print("=== Row count comparison ===")
    print(f"  real Binance fetch : {len(a):>6} bars  ({pd.Timestamp(a['timestamp'].iloc[0], unit='ms')} → {pd.Timestamp(a['timestamp'].iloc[-1], unit='ms')})")
    print(f"  curated CSV        : {len(b):>6} bars  ({pd.Timestamp(b['timestamp'].iloc[0], unit='ms')} → {pd.Timestamp(b['timestamp'].iloc[-1], unit='ms')})")

    a_slim = a[["timestamp", "open", "high", "low", "close", "volume"]].astype({"open": float, "high": float, "low": float, "close": float, "volume": float})
    b_slim = b[["timestamp", "open", "high", "low", "close", "volume"]].astype({"open": float, "high": float, "low": float, "close": float, "volume": float})

    merged = a_slim.merge(b_slim, on="timestamp", suffixes=("_new", "_ref"), how="inner")
    only_new = len(a) - len(merged)
    only_ref = len(b) - len(merged)
    print(f"  common bars        : {len(merged):>6}")
    print(f"  only in new fetch  : {only_new:>6}")
    print(f"  only in curated    : {only_ref:>6}")

    print()
    print(f"=== Per-field comparison ({len(merged)} common bars) ===")
    print(f"{'field':<8} {'n_differ':>10} {'pct':>8} {'max_abs':>14} {'max_rel':>12} {'mean_rel':>12}")
    for field in ["open", "high", "low", "close", "volume"]:
        n = merged[f"{field}_new"].to_numpy()
        r = merged[f"{field}_ref"].to_numpy()
        abs_diff = np.abs(n - r)
        rel_diff = abs_diff / np.maximum(np.maximum(np.abs(n), np.abs(r)), 1e-9)
        n_diff = int((abs_diff > 1e-6).sum())
        pct = 100 * n_diff / len(merged)
        print(f"{field:<8} {n_diff:>10} {pct:>7.2f}% {abs_diff.max():>14.6f} {rel_diff.max():>11.4%} {rel_diff.mean():>11.6%}")

    # Verdict
    close_rel = np.abs(merged["close_new"] - merged["close_ref"]) / np.maximum(np.abs(merged["close_ref"]), 1e-9)
    volume_rel = np.abs(merged["volume_new"] - merged["volume_ref"]) / np.maximum(np.abs(merged["volume_ref"]), 1e-9)
    max_close_rel = close_rel.max()
    mean_close_rel = close_rel.mean()
    print()
    print("=== Verdict ===")
    if max_close_rel < 0.001 and mean_close_rel < 0.0001:
        print("  PRICES MATCH — the curated CSV is real Binance futures (or equivalent source).")
        print(f"  max close rel diff: {max_close_rel:.6%}, mean: {mean_close_rel:.6%}")
    elif max_close_rel < 0.01:
        print("  PRICES CLOSE — likely same data with minor float precision or tiny source differences.")
        print(f"  max close rel diff: {max_close_rel:.6%}, mean: {mean_close_rel:.6%}")
    else:
        print("  PRICES DIVERGE — the curated CSV is from a different source.")
        print(f"  max close rel diff: {max_close_rel:.6%}, mean: {mean_close_rel:.6%}")
        # Show top 5 divergences for investigation
        worst = merged.assign(diff=np.abs(merged["close_new"] - merged["close_ref"])).nlargest(5, "diff")
        print("  Top 5 divergent bars (close):")
        for _, row in worst.iterrows():
            ts = pd.Timestamp(row["timestamp"], unit="ms")
            print(f"    {ts}  fetch={row['close_new']:.4f}  csv={row['close_ref']:.4f}")

    print()
    if max_close_rel < 0.001:
        print(f"RECOMMENDATION: you can switch train_model.py to read '{new_csv.name}' in place of the curated CSV")
        print("                and regenerate it any time via `python download_data.py` to extend the training window.")
    else:
        print(f"RECOMMENDATION: the curated CSV and the real Binance fetch disagree — inspect the top-diff bars above")
        print("                before switching training data source.")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", default=DEFAULT_START, help="ISO start date (default: 2020-04-04T22:00:00Z)")
    parser.add_argument("--only-compare", action="store_true", help="Skip download, just compare existing CSVs")
    args = parser.parse_args()

    if not args.only_compare:
        since_ms = int(pd.Timestamp(args.start).tz_convert("UTC").timestamp() * 1000) if pd.Timestamp(args.start).tzinfo else int(pd.Timestamp(args.start, tz="UTC").timestamp() * 1000)
        client = make_real_binance_client()
        df = fetch_paginated(client, SYMBOL, TIMEFRAME, since_ms)
        df.to_csv(OUTPUT_CSV, index=False)
        print(f"[download] Wrote {len(df)} bars -> {OUTPUT_CSV}")
    else:
        print("[download] --only-compare: skipping fetch")

    compare(OUTPUT_CSV, REFERENCE_CSV)
    return 0


if __name__ == "__main__":
    sys.exit(main())

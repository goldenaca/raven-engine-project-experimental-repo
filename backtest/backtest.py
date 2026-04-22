"""
Full engine backtester — replicates the production bot logic over historical data.

Usage:
    python backtest.py                              # full 6 years, $10k, compound
    python backtest.py --capital 50000              # custom starting capital
    python backtest.py --start 2024-01-01           # start date filter
    python backtest.py --slippage 5                 # add 5 bps slippage
    python backtest.py --no-compound                # fixed capital mode
    python backtest.py --csv path/to/data.csv       # alternative data source
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import pandas as pd

# Add ml/ to path for train_model imports
ML_DIR = Path(__file__).resolve().parent.parent / "ml"
sys.path.insert(0, str(ML_DIR))

from train_model import (
    FEATURE_NAMES,
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
)

# Add backtest/ to path for local imports
sys.path.insert(0, str(Path(__file__).resolve().parent))

from predictor import load_model
from report import print_summary, write_report
from simulator import BacktestConfig, run_simulation

DEFAULT_CSV = ML_DIR / "data" / "btc_1h_6years.csv"
DEFAULT_FEE_RT = 0.0012


def load_csv(path: Path) -> pd.DataFrame:
    """Load 1H candle CSV with timestamp in ms."""
    df = pd.read_csv(path)
    dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
    df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    return df


def main() -> int:
    parser = argparse.ArgumentParser(description="Full engine backtester")
    parser.add_argument("--csv", type=str, default=str(DEFAULT_CSV), help="Path to 1H candle CSV")
    parser.add_argument("--capital", type=float, default=10_000, help="Starting capital (USD)")
    parser.add_argument("--start", type=str, default=None, help="Start date filter (YYYY-MM-DD)")
    parser.add_argument("--end", type=str, default=None, help="End date filter (YYYY-MM-DD)")
    parser.add_argument("--slippage", type=float, default=0, help="Slippage in bps")
    parser.add_argument("--fee", type=float, default=DEFAULT_FEE_RT, help="Round-trip fee as decimal")
    parser.add_argument("--no-compound", action="store_true", help="Fixed capital (no compounding)")
    # Experiment flags
    parser.add_argument("--model", type=str, default=None, help="Path to model.json (default: backend/src/ml/model.json)")
    parser.add_argument("--disable-daily-rsi-filter", action="store_true", help="Exp D: skip Daily RSI gate")
    parser.add_argument("--sizing-mode", choices=["linear", "afml"], default="linear", help="Exp E: bet-sizing mode")
    parser.add_argument("--short-use-atr", action="store_true", help="Exp F: SHORT uses ATR SL/TP instead of fixed pct")
    parser.add_argument("--short-sl-atr-mult", type=float, default=2.0, help="Exp F: SHORT SL ATR multiplier")
    parser.add_argument("--short-tp-atr-mult", type=float, default=4.0, help="Exp F: SHORT TP ATR multiplier")
    parser.add_argument("--report-out", type=str, default=None, help="Path for JSON report (default: reports/backtest_result.json)")
    parser.add_argument("--summary-json-out", type=str, default=None, help="Path for compact summary JSON (for orchestrators)")
    parser.add_argument("--quiet", action="store_true", help="Suppress per-run printout (orchestrators)")
    args = parser.parse_args()

    csv_path = Path(args.csv)
    if not csv_path.exists():
        print(f"[error] CSV not found: {csv_path}")
        return 1

    # Load data
    print(f"[load] Reading {csv_path.name}...")
    df_1h = load_csv(csv_path)

    # Apply date filters
    if args.start:
        start_ms = int(pd.Timestamp(args.start, tz="UTC").timestamp() * 1000)
        df_1h = df_1h[df_1h["timestamp"] >= start_ms].reset_index(drop=True)
    if args.end:
        end_ms = int(pd.Timestamp(args.end, tz="UTC").timestamp() * 1000)
        df_1h = df_1h[df_1h["timestamp"] <= end_ms].reset_index(drop=True)

    print(f"[load] {len(df_1h)} 1H candles")
    print(f"[load] {pd.Timestamp(df_1h['timestamp'].iloc[0], unit='ms')} -> {pd.Timestamp(df_1h['timestamp'].iloc[-1], unit='ms')}")

    # Build candles and features
    print("[build] Computing candles and features...")
    t0 = time.time()

    df_4h = build_candles(df_1h, 4)
    df_2h = build_candles(df_1h, 2)
    df_daily = build_candles(df_1h, 24)

    ind_4h = compute_engine_indicators(df_4h)
    ind_2h = compute_engine_indicators(df_2h)
    daily_feat = compute_daily_features(df_daily)

    feat_4h = build_feature_matrix(df_4h, ind_4h, daily_feat)
    feat_2h = build_feature_matrix(df_2h, ind_2h, daily_feat)

    print(f"[build] 4H: {len(df_4h)} candles, {len(feat_4h)} feature rows")
    print(f"[build] 2H: {len(df_2h)} candles, {len(feat_2h)} feature rows")
    print(f"[build] Daily: {len(df_daily)} candles, {len(daily_feat)} feature rows")
    print(f"[build] Done in {time.time() - t0:.1f}s")

    # Load ML model (optional custom path)
    model_path = Path(args.model) if args.model else None
    model = load_model(model_path) if model_path else load_model()
    if not args.quiet:
        print(f"[model] Loaded v{model['version']} from {model_path or '<default>'}")

    # Build BacktestConfig with experiment flags
    cfg = BacktestConfig(
        capital=args.capital,
        fee_rt=args.fee,
        slippage_bps=args.slippage,
        compound=not args.no_compound,
        disable_daily_rsi_filter=args.disable_daily_rsi_filter,
        sizing_mode=args.sizing_mode,
        short_use_atr=args.short_use_atr,
        short_sl_atr_mult=args.short_sl_atr_mult,
        short_tp_atr_mult=args.short_tp_atr_mult,
    )

    # Run simulation
    if not args.quiet:
        print("[sim] Running full engine simulation...")
    t0 = time.time()

    trades = run_simulation(
        df_1h=df_1h,
        feat_4h=feat_4h,
        feat_2h=feat_2h,
        ind_4h=ind_4h,
        ind_2h=ind_2h,
        df_4h=df_4h,
        df_2h=df_2h,
        daily_feat=daily_feat,
        model=model,
        cfg=cfg,
    )

    if not args.quiet:
        print(f"[sim] Done in {time.time() - t0:.1f}s - {len(trades)} trades")

    # Report
    config = {
        "capital": args.capital,
        "slippage_bps": args.slippage,
        "fee_rt": args.fee,
        "compound": not args.no_compound,
        "data_source": csv_path.name,
        "model_version": model["version"],
        "n_candles_1h": len(df_1h),
        "disable_daily_rsi_filter": args.disable_daily_rsi_filter,
        "sizing_mode": args.sizing_mode,
        "short_use_atr": args.short_use_atr,
        "short_sl_atr_mult": args.short_sl_atr_mult,
        "short_tp_atr_mult": args.short_tp_atr_mult,
    }

    if not args.quiet:
        print_summary(trades, config)
    report_out = Path(args.report_out) if args.report_out else None
    write_report(trades, config, report_out)

    # Compact summary JSON for orchestrators (single-line, easy to parse)
    if args.summary_json_out:
        from report import compute_stats
        long_trades = [t for t in trades if t["side"] == "long"]
        short_trades = [t for t in trades if t["side"] == "short"]
        summary = {
            "config": config,
            "long": compute_stats(long_trades, "long"),
            "short": compute_stats(short_trades, "short"),
            "combined": compute_stats(trades, "combined"),
        }
        import json as _json
        Path(args.summary_json_out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.summary_json_out).write_text(_json.dumps(summary, indent=2))

    return 0


if __name__ == "__main__":
    sys.exit(main())

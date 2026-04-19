"""
Backtest reporting: compute stats, print summary, write JSON.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

REPORTS_DIR = Path(__file__).resolve().parent / "reports"
REPORTS_DIR.mkdir(exist_ok=True)


def compute_stats(trades: list[dict], label: str) -> dict[str, Any]:
    """Stats in account-return terms — each trade's PnL normalized by capital at entry.
    This reflects actual capital drawdown and captures sizing effects (cap 2.0, vol-scale).
    Matches the metric used by backtest/experiments.py so numbers are comparable.
    """
    if not trades:
        return {"label": label, "n_trades": 0, "wr": 0, "pf": 0, "total_pnl_pct": 0,
                "max_dd_pct": 0, "avg_hold_hours": 0}

    # Account-return %: what each trade earned as % of capital at entry
    acct_returns = np.array([
        (t["pnl_abs"] / t["capital_at_entry"]) * 100 if t["capital_at_entry"] > 0 else 0.0
        for t in trades
    ])
    wins = acct_returns > 0
    n = len(acct_returns)
    wr = float(wins.mean()) if n > 0 else 0.0
    gross_win = float(acct_returns[wins].sum()) if wins.any() else 0.0
    gross_loss = float(-acct_returns[~wins].sum()) if (~wins).any() else 0.0
    pf = gross_win / gross_loss if gross_loss > 0 else float("inf")
    total_pnl = float(acct_returns.sum())

    # Max drawdown on cumulative account-return curve
    cum = np.cumsum(acct_returns)
    peak = np.maximum.accumulate(cum)
    dd = cum - peak
    max_dd = float(dd.min()) if len(dd) > 0 else 0.0

    avg_hold = float(np.mean([t["hold_hours"] for t in trades]))

    return {
        "label": label,
        "n_trades": n,
        "wr": round(wr, 4),
        "pf": round(pf, 3),
        "total_pnl_pct": round(total_pnl, 2),
        "max_dd_pct": round(max_dd, 2),
        "avg_hold_hours": round(avg_hold, 1),
    }


def compute_per_year(trades: list[dict]) -> list[dict]:
    if not trades:
        return []
    df = pd.DataFrame(trades)
    df["year"] = pd.to_datetime(df["entry_ts"], unit="ms").dt.year
    rows = []
    for year, grp in df.groupby("year"):
        long_t = grp[grp["side"] == "long"]
        short_t = grp[grp["side"] == "short"]
        rows.append({
            "year": int(year),
            "long_trades": len(long_t),
            "long_pnl": round(float(long_t["pnl_pct"].sum()), 2) if len(long_t) > 0 else 0,
            "short_trades": len(short_t),
            "short_pnl": round(float(short_t["pnl_pct"].sum()), 2) if len(short_t) > 0 else 0,
            "total_trades": len(grp),
            "total_pnl": round(float(grp["pnl_pct"].sum()), 2),
        })
    return rows


def print_summary(trades: list[dict], config: dict[str, Any]) -> None:
    long_trades = [t for t in trades if t["side"] == "long"]
    short_trades = [t for t in trades if t["side"] == "short"]

    long_s = compute_stats(long_trades, "LONG")
    short_s = compute_stats(short_trades, "SHORT")
    all_s = compute_stats(trades, "COMBINED")
    per_year = compute_per_year(trades)

    start_cap = config["capital"]
    final_cap = trades[-1]["capital_after"] if trades else start_cap

    print()
    print("=" * 70)
    print("BACKTEST RESULTS")
    print("=" * 70)
    if trades:
        t0 = pd.Timestamp(trades[0]["entry_ts"], unit="ms")
        t1 = pd.Timestamp(trades[-1]["exit_ts"], unit="ms")
        print(f"Period: {t0} -> {t1}")
    cap_return = (final_cap / start_cap - 1) * 100 if start_cap > 0 else 0
    print(f"Capital: ${start_cap:,.0f} -> ${final_cap:,.2f} ({cap_return:+,.1f}%)")
    print(f"Slippage: {config.get('slippage_bps', 0)} bps | Fees: {config.get('fee_rt', 0.0012)*100:.2f}% RT | Compound: {config.get('compound', True)}")
    print()

    header = f"{'':>14} {'LONG':>10} {'SHORT':>10} {'COMBINED':>10}"
    print(header)
    print("-" * len(header))
    print(f"{'Trades':>14} {long_s['n_trades']:>10} {short_s['n_trades']:>10} {all_s['n_trades']:>10}")
    print(f"{'Win Rate':>14} {long_s['wr']*100:>9.1f}% {short_s['wr']*100:>9.1f}% {all_s['wr']*100:>9.1f}%")
    print(f"{'Profit Factor':>14} {long_s['pf']:>10.2f} {short_s['pf']:>10.2f} {all_s['pf']:>10.2f}")
    print(f"{'Total PnL':>14} {long_s['total_pnl_pct']:>+9.1f}% {short_s['total_pnl_pct']:>+9.1f}% {all_s['total_pnl_pct']:>+9.1f}%")
    print(f"{'Max Drawdown':>14} {long_s['max_dd_pct']:>9.1f}% {short_s['max_dd_pct']:>9.1f}% {all_s['max_dd_pct']:>9.1f}%")
    print(f"{'Avg Hold':>14} {long_s['avg_hold_hours']:>9.1f}h {short_s['avg_hold_hours']:>9.1f}h {all_s['avg_hold_hours']:>9.1f}h")

    if per_year:
        print()
        print("PER YEAR")
        print(f"{'Year':>6} {'LONG PnL':>10} {'SHORT PnL':>10} {'Combined':>10} {'Trades':>8}")
        print("-" * 50)
        for row in per_year:
            print(f"{row['year']:>6} {row['long_pnl']:>+9.1f}% {row['short_pnl']:>+9.1f}% {row['total_pnl']:>+9.1f}% {row['total_trades']:>8}")

    print()


def write_report(trades: list[dict], config: dict[str, Any], path: Path | None = None) -> Path:
    long_trades = [t for t in trades if t["side"] == "long"]
    short_trades = [t for t in trades if t["side"] == "short"]

    report = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "config": config,
        "summary": {
            "long": compute_stats(long_trades, "long"),
            "short": compute_stats(short_trades, "short"),
            "combined": compute_stats(trades, "combined"),
        },
        "per_year": compute_per_year(trades),
        "trades": trades,
    }

    out = path or (REPORTS_DIR / "backtest_result.json")
    out.write_text(json.dumps(report, indent=2))
    print(f"[report] {out}")
    return out

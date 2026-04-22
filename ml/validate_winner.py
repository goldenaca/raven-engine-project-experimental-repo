"""
Validate the v2.2.0 winner (ABC_plus_H005) against the v2.1.2 baseline across
multiple stress tests BEFORE adopting to production.

Runs 4 validation suites:
  regime      — specific crisis/bull windows (COVID aftermath, LUNA, FTX, etc.)
  sensitivity — slippage × fee grid
  rolling     — 12-month rolling windows across full data
  bootstrap   — resample trades with replacement for PnL/DD confidence intervals

Outputs to ml/results/validation/:
  - regime.csv
  - sensitivity.csv
  - rolling.csv
  - bootstrap.json
  - README.md (auto-generated summary)

Usage:
    python validate_winner.py --suite regime
    python validate_winner.py --suite sensitivity
    python validate_winner.py --suite rolling
    python validate_winner.py --suite bootstrap
    python validate_winner.py --suite all
"""
from __future__ import annotations

import argparse
import csv
import json
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
MODELS_DIR = ROOT / "models" / "experiments"
OUT_DIR = ROOT / "results" / "validation"
OUT_DIR.mkdir(parents=True, exist_ok=True)

BASELINE_MODEL = MODELS_DIR / "model_baseline.json"
WINNER_MODEL = MODELS_DIR / "model_ABC_plus_H005.json"

SUMMARIES_DIR = OUT_DIR / "summaries"
SUMMARIES_DIR.mkdir(parents=True, exist_ok=True)


# ── Low-level runner ─────────────────────────────────────────────────────

def run_backtest(
    model: Path,
    start: str | None = None,
    end: str | None = None,
    slippage: float = 0,
    fee: float = 0.0012,
    tag: str = "",
) -> dict[str, Any]:
    """Invoke backtest.py and return the summary dict."""
    summary_path = SUMMARIES_DIR / f"summary_{tag}.json"
    fullreport_path = SUMMARIES_DIR / f"fullreport_{tag}.json"
    cmd = [
        sys.executable, str(REPO / "backtest" / "backtest.py"),
        "--model", str(model),
        "--summary-json-out", str(summary_path),
        "--report-out", str(fullreport_path),
        "--slippage", str(slippage),
        "--fee", str(fee),
        "--quiet",
    ]
    if start:
        cmd += ["--start", start]
    if end:
        cmd += ["--end", end]
    res = subprocess.run(cmd, cwd=REPO, text=True, capture_output=True)
    if res.returncode != 0:
        print(f"[error] {tag} failed: {res.stderr[-400:]}", file=sys.stderr)
        return {}
    return json.loads(summary_path.read_text())


# ── Suite 1: regime windows ──────────────────────────────────────────────

REGIMES: list[tuple[str, str, str, str]] = [
    # (id, description, start, end)
    ("covid_aftermath", "COVID aftermath (first 3 months of our data)",    "2020-04-01", "2020-06-30"),
    ("bull_2020_h2",    "H2 2020 bull run buildup",                        "2020-07-01", "2020-12-31"),
    ("bull_2021_full",  "Full 2021 bull run + May crash",                  "2021-01-01", "2021-12-31"),
    ("bear_2022_full",  "Full 2022 bear market (top to bottom)",           "2022-01-01", "2022-12-31"),
    ("luna_crash",      "LUNA/UST collapse window",                         "2022-05-01", "2022-06-30"),
    ("ftx_collapse",    "FTX bankruptcy window",                            "2022-10-15", "2022-12-15"),
    ("banking_2023",    "US banking crisis + BTC rally",                    "2023-03-01", "2023-04-30"),
    ("bull_2024",       "2024 bull run (ETF approval + halving)",           "2024-01-01", "2024-12-31"),
    ("chop_2025",       "2025 choppy / sideways",                            "2025-01-01", "2025-12-31"),
    ("recent_12m",      "Last 12 months (out-of-time)",                     "2025-04-21", "2026-04-21"),
]


def suite_regime() -> None:
    print("\n=== REGIME VALIDATION ===")
    rows: list[dict[str, Any]] = []
    for rid, desc, start, end in REGIMES:
        for model_name, model_path in [("baseline", BASELINE_MODEL), ("winner", WINNER_MODEL)]:
            tag = f"regime_{rid}_{model_name}"
            t0 = time.time()
            s = run_backtest(model_path, start=start, end=end, tag=tag)
            elapsed = time.time() - t0
            if not s:
                continue
            c = s["combined"]
            rows.append({
                "regime": rid, "description": desc,
                "start": start, "end": end, "model": model_name,
                "n_trades": c["n_trades"], "wr_pct": round(c["wr"] * 100, 2),
                "pf": c["pf"], "pnl_pct": c["total_pnl_pct"],
                "dd_pct": c["max_dd_pct"], "avg_h": c["avg_hold_hours"],
                "sec": round(elapsed, 1),
            })
            print(f"  {rid:<18s} {model_name:<8s}  n={c['n_trades']:>4}  WR={c['wr']*100:>5.1f}%  "
                  f"PF={c['pf']:>5.2f}  PnL={c['total_pnl_pct']:>+8.1f}%  DD={c['max_dd_pct']:>+6.1f}%")

    # Diff table
    csv_path = OUT_DIR / "regime.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        if rows:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
    print(f"[regime] saved -> {csv_path}")


# ── Suite 2: sensitivity (slippage × fee grid) ───────────────────────────

SLIPPAGE_BPS = [0, 2, 5, 10]
FEES = [0.0012, 0.0015, 0.0020]  # 12, 15, 20 bps RT


def suite_sensitivity() -> None:
    print("\n=== SENSITIVITY (SLIPPAGE × FEE) ===")
    rows: list[dict[str, Any]] = []
    for slip in SLIPPAGE_BPS:
        for fee in FEES:
            for model_name, model_path in [("baseline", BASELINE_MODEL), ("winner", WINNER_MODEL)]:
                tag = f"sens_slip{slip}_fee{int(fee*10000)}_{model_name}"
                t0 = time.time()
                s = run_backtest(model_path, slippage=slip, fee=fee, tag=tag)
                elapsed = time.time() - t0
                if not s:
                    continue
                c = s["combined"]
                rows.append({
                    "slippage_bps": slip, "fee_bps": int(fee * 10000),
                    "model": model_name,
                    "n_trades": c["n_trades"], "wr_pct": round(c["wr"] * 100, 2),
                    "pf": c["pf"], "pnl_pct": c["total_pnl_pct"], "dd_pct": c["max_dd_pct"],
                    "sec": round(elapsed, 1),
                })
                print(f"  slip={slip:>2}bps  fee={int(fee*10000):>2}bps  {model_name:<8s}  "
                      f"PnL={c['total_pnl_pct']:>+9.1f}%  DD={c['max_dd_pct']:>+6.1f}%  PF={c['pf']:>5.2f}")

    csv_path = OUT_DIR / "sensitivity.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        if rows:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
    print(f"[sensitivity] saved -> {csv_path}")


# ── Suite 3: rolling 12-month windows ────────────────────────────────────

def suite_rolling(window_months: int = 12, step_months: int = 2) -> None:
    print(f"\n=== ROLLING WINDOWS ({window_months}mo window, {step_months}mo step) ===")
    # Full span: 2020-04 → 2026-04 = 72 months of data
    start_ts = pd.Timestamp("2020-04-21", tz="UTC")
    end_ts = pd.Timestamp("2026-04-21", tz="UTC")

    # Generate windows starting at 2020-04-21, 2020-06-21, ... such that window fits
    windows: list[tuple[str, str]] = []
    cursor = start_ts
    while cursor + pd.DateOffset(months=window_months) <= end_ts:
        ws = cursor.strftime("%Y-%m-%d")
        we = (cursor + pd.DateOffset(months=window_months)).strftime("%Y-%m-%d")
        windows.append((ws, we))
        cursor = cursor + pd.DateOffset(months=step_months)

    rows: list[dict[str, Any]] = []
    for i, (ws, we) in enumerate(windows):
        row: dict[str, Any] = {"window": f"{ws}_to_{we}", "start": ws, "end": we}
        for model_name, model_path in [("baseline", BASELINE_MODEL), ("winner", WINNER_MODEL)]:
            tag = f"roll_{i:02d}_{model_name}"
            s = run_backtest(model_path, start=ws, end=we, tag=tag)
            if not s:
                continue
            c = s["combined"]
            row[f"{model_name}_n"] = c["n_trades"]
            row[f"{model_name}_pnl"] = c["total_pnl_pct"]
            row[f"{model_name}_dd"] = c["max_dd_pct"]
            row[f"{model_name}_pf"] = c["pf"]
            row[f"{model_name}_wr"] = round(c["wr"] * 100, 2)
        # Deltas (winner - baseline)
        try:
            row["d_pnl"] = round(row["winner_pnl"] - row["baseline_pnl"], 2)
            row["d_dd"] = round(row["winner_dd"] - row["baseline_dd"], 2)  # less negative = better
            row["d_pf"] = round(row["winner_pf"] - row["baseline_pf"], 2)
            row["winner_better_pnl"] = row["d_pnl"] > 0
            row["winner_better_dd"] = row["d_dd"] > 0  # winner DD less negative than baseline
            row["winner_better_both"] = row["winner_better_pnl"] and row["winner_better_dd"]
        except KeyError:
            continue
        rows.append(row)
        print(f"  [{i+1:>2d}/{len(windows)}] {ws} -> {we}  "
              f"dPnL={row['d_pnl']:>+7.1f}%  dDD={row['d_dd']:>+5.1f}pp  "
              f"winner={'YES' if row['winner_better_both'] else 'no '}")

    csv_path = OUT_DIR / "rolling.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        if rows:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
    print(f"[rolling] saved -> {csv_path}")

    # Aggregate
    if rows:
        n = len(rows)
        n_pnl_win = sum(1 for r in rows if r.get("winner_better_pnl"))
        n_dd_win = sum(1 for r in rows if r.get("winner_better_dd"))
        n_both = sum(1 for r in rows if r.get("winner_better_both"))
        mean_dpnl = float(np.mean([r["d_pnl"] for r in rows]))
        mean_ddd = float(np.mean([r["d_dd"] for r in rows]))
        print(f"\n[rolling] SUMMARY across {n} windows:")
        print(f"  Winner beats baseline on PnL:  {n_pnl_win}/{n}  ({n_pnl_win/n*100:.0f}%)")
        print(f"  Winner beats baseline on DD:   {n_dd_win}/{n}  ({n_dd_win/n*100:.0f}%)")
        print(f"  Winner beats on BOTH:          {n_both}/{n}   ({n_both/n*100:.0f}%)")
        print(f"  Mean delta PnL: {mean_dpnl:+.2f}pp per window")
        print(f"  Mean delta DD:  {mean_ddd:+.2f}pp per window")


# ── Suite 4: bootstrap CI on trades ──────────────────────────────────────

def _load_trades(report_path: Path) -> list[dict[str, Any]]:
    return json.loads(report_path.read_text())["trades"]


def _compute_stats_from_trades(trades: list[dict[str, Any]]) -> tuple[float, float]:
    """Recompute (total_pnl_pct, max_dd_pct) from a resampled trade list.

    Uses per-trade account-return % = pnl_abs / capital_at_entry * 100.
    This matches the metric used by backtest/report.py compute_stats() so
    numbers are directly comparable. Resampling these returns and cumsumming
    gives a "non-compounded total return" — a standard bootstrap statistic
    that sidesteps the ordering-dependence of compounded capital curves.
    """
    if not trades:
        return 0.0, 0.0
    rets = np.array([
        (t["pnl_abs"] / t["capital_at_entry"]) * 100 if t["capital_at_entry"] > 0 else 0.0
        for t in trades
    ])
    total_pnl = float(rets.sum())
    cum = np.cumsum(rets)
    peak = np.maximum.accumulate(cum)
    dd = cum - peak
    max_dd = float(dd.min()) if len(dd) > 0 else 0.0
    return total_pnl, max_dd


def suite_bootstrap(n_iter: int = 2000) -> None:
    print(f"\n=== BOOTSTRAP CI ({n_iter} resamples) ===")

    baseline_report = SUMMARIES_DIR / "summary_baseline_full.json"
    winner_report = SUMMARIES_DIR / "summary_winner_full.json"

    # First run the full backtest to get trades
    print("  running full baseline backtest...")
    run_backtest(BASELINE_MODEL, tag="baseline_full")
    print("  running full winner backtest...")
    run_backtest(WINNER_MODEL, tag="winner_full")

    baseline_full = SUMMARIES_DIR / "fullreport_baseline_full.json"
    winner_full = SUMMARIES_DIR / "fullreport_winner_full.json"
    baseline_trades = _load_trades(baseline_full)
    winner_trades = _load_trades(winner_full)
    print(f"  loaded baseline={len(baseline_trades)} trades, winner={len(winner_trades)} trades")

    # Point estimates (non-compounded %)
    b_pnl, b_dd = _compute_stats_from_trades(baseline_trades)
    w_pnl, w_dd = _compute_stats_from_trades(winner_trades)
    print(f"  Point estimate (non-compounded): baseline PnL={b_pnl:+.1f}%  DD={b_dd:+.1f}%")
    print(f"  Point estimate (non-compounded): winner   PnL={w_pnl:+.1f}%  DD={w_dd:+.1f}%")

    # Bootstrap
    rng = np.random.default_rng(seed=42)
    n_b = len(baseline_trades)
    n_w = len(winner_trades)
    b_pnls, b_dds, w_pnls, w_dds = [], [], [], []
    diff_pnl, diff_dd = [], []
    for _ in range(n_iter):
        b_sample = [baseline_trades[i] for i in rng.integers(0, n_b, n_b)]
        w_sample = [winner_trades[i] for i in rng.integers(0, n_w, n_w)]
        bp, bd = _compute_stats_from_trades(b_sample)
        wp, wd = _compute_stats_from_trades(w_sample)
        b_pnls.append(bp); b_dds.append(bd)
        w_pnls.append(wp); w_dds.append(wd)
        diff_pnl.append(wp - bp)
        diff_dd.append(wd - bd)

    def ci(arr: list[float], lo: float = 2.5, hi: float = 97.5) -> tuple[float, float]:
        return float(np.percentile(arr, lo)), float(np.percentile(arr, hi))

    result: dict[str, Any] = {
        "n_resamples": n_iter,
        "n_trades": {"baseline": n_b, "winner": n_w},
        "point_estimate_noncompound": {
            "baseline": {"pnl_pct": round(b_pnl, 2), "dd_pct": round(b_dd, 2)},
            "winner":   {"pnl_pct": round(w_pnl, 2), "dd_pct": round(w_dd, 2)},
        },
        "ci_95": {
            "baseline_pnl": [round(x, 2) for x in ci(b_pnls)],
            "baseline_dd":  [round(x, 2) for x in ci(b_dds)],
            "winner_pnl":   [round(x, 2) for x in ci(w_pnls)],
            "winner_dd":    [round(x, 2) for x in ci(w_dds)],
            "diff_pnl_winner_minus_baseline": [round(x, 2) for x in ci(diff_pnl)],
            "diff_dd_winner_minus_baseline":  [round(x, 2) for x in ci(diff_dd)],
        },
        "prob": {
            "winner_pnl_gt_baseline": round(float(np.mean(np.array(diff_pnl) > 0)), 4),
            "winner_dd_better_than_baseline": round(float(np.mean(np.array(diff_dd) > 0)), 4),
        },
    }

    out = OUT_DIR / "bootstrap.json"
    out.write_text(json.dumps(result, indent=2))

    print(f"\n  95% CI baseline PnL: [{result['ci_95']['baseline_pnl'][0]:+.1f}%, {result['ci_95']['baseline_pnl'][1]:+.1f}%]")
    print(f"  95% CI winner   PnL: [{result['ci_95']['winner_pnl'][0]:+.1f}%, {result['ci_95']['winner_pnl'][1]:+.1f}%]")
    print(f"  95% CI baseline DD:  [{result['ci_95']['baseline_dd'][0]:+.1f}%, {result['ci_95']['baseline_dd'][1]:+.1f}%]")
    print(f"  95% CI winner   DD:  [{result['ci_95']['winner_dd'][0]:+.1f}%, {result['ci_95']['winner_dd'][1]:+.1f}%]")
    print(f"  95% CI diff PnL (W-B): [{result['ci_95']['diff_pnl_winner_minus_baseline'][0]:+.1f}%, {result['ci_95']['diff_pnl_winner_minus_baseline'][1]:+.1f}%]")
    print(f"  95% CI diff DD  (W-B): [{result['ci_95']['diff_dd_winner_minus_baseline'][0]:+.1f}%, {result['ci_95']['diff_dd_winner_minus_baseline'][1]:+.1f}%]")
    print(f"  P(winner PnL > baseline): {result['prob']['winner_pnl_gt_baseline']*100:.1f}%")
    print(f"  P(winner DD better than baseline): {result['prob']['winner_dd_better_than_baseline']*100:.1f}%")
    print(f"[bootstrap] saved -> {out}")


# ── Main ─────────────────────────────────────────────────────────────────

def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--suite", choices=["regime", "sensitivity", "rolling", "bootstrap", "all"], required=True)
    p.add_argument("--bootstrap-n", type=int, default=2000)
    p.add_argument("--rolling-window", type=int, default=12)
    p.add_argument("--rolling-step", type=int, default=2)
    args = p.parse_args()

    if not BASELINE_MODEL.exists():
        print(f"[error] missing {BASELINE_MODEL}. Run 'python run_experiments.py --only baseline' first.", file=sys.stderr)
        return 1
    if not WINNER_MODEL.exists():
        print(f"[error] missing {WINNER_MODEL}. Run 'python run_experiments.py --only ABC_plus_H005' first.", file=sys.stderr)
        return 1

    t_start = time.time()
    if args.suite in ("regime", "all"):
        suite_regime()
    if args.suite in ("sensitivity", "all"):
        suite_sensitivity()
    if args.suite in ("rolling", "all"):
        suite_rolling(args.rolling_window, args.rolling_step)
    if args.suite in ("bootstrap", "all"):
        suite_bootstrap(args.bootstrap_n)
    print(f"\nTotal wall time: {time.time() - t_start:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())

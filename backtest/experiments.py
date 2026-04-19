"""
Phase 2 experiments: parameter sweeps to find improvements over v2.1.0 baseline.

Runs 4 sweeps using the full engine backtester:
  A. SL/TP geometry for SHORT (ATR-based vs fixed %)
  B. ML confidence multiplier cap (1.0, 1.2, 1.5, 1.8, 2.0)
  C. Threshold fine-tuning (LONG and SHORT)
  D. Continuous vol-scale sizing (vs 5-tier discrete)

Usage:
    python backtest/experiments.py              # run all 4
    python backtest/experiments.py --exp A      # run one
    python backtest/experiments.py --compound   # use compounding capital

Outputs: backtest/reports/experiments/{expA|expB|expC|expD}.json
         backtest/reports/experiments/summary.json
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

# ml/ path for train_model imports
ML_DIR = Path(__file__).resolve().parent.parent / "ml"
sys.path.insert(0, str(ML_DIR))

from train_model import (
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
)

# backtest/ path for local imports
sys.path.insert(0, str(Path(__file__).resolve().parent))

from predictor import load_model
from simulator import BacktestConfig, run_simulation

DATA_CSV = ML_DIR / "data" / "btc_1h_6years.csv"
REPORTS_DIR = Path(__file__).resolve().parent / "reports" / "experiments"
REPORTS_DIR.mkdir(parents=True, exist_ok=True)


# ── Shared data loading (cached across experiments) ──

_cache: dict[str, Any] = {}


def load_data() -> dict[str, Any]:
    """Load CSV + build all features. Cached to run once across all experiments."""
    if _cache:
        return _cache

    print(f"[load] {DATA_CSV.name}...")
    df = pd.read_csv(DATA_CSV)
    dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
    df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df_1h = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)

    print(f"[load] {len(df_1h)} 1H candles; building features...")
    t0 = time.time()
    df_4h = build_candles(df_1h, 4)
    df_2h = build_candles(df_1h, 2)
    df_daily = build_candles(df_1h, 24)
    ind_4h = compute_engine_indicators(df_4h)
    ind_2h = compute_engine_indicators(df_2h)
    daily_feat = compute_daily_features(df_daily)
    feat_4h = build_feature_matrix(df_4h, ind_4h, daily_feat)
    feat_2h = build_feature_matrix(df_2h, ind_2h, daily_feat)
    print(f"[load] features built in {time.time()-t0:.1f}s")

    model = load_model()
    print(f"[load] model v{model['version']}")

    _cache.update(dict(
        df_1h=df_1h, feat_4h=feat_4h, feat_2h=feat_2h,
        ind_4h=ind_4h, ind_2h=ind_2h,
        df_4h=df_4h, df_2h=df_2h, daily_feat=daily_feat,
        model=model,
    ))
    return _cache


# ── Metrics ──

def summarize(trades: list[dict[str, Any]], side: str | None = None) -> dict[str, Any]:
    """Compute WR, PF, total account return %, drawdown, Sharpe for a set of trades.

    PnL is expressed as % of account at entry (pnl_abs / capital_at_entry).
    This reflects actual account return and captures sizing differences.
    Sharpe is return/stddev of per-trade account returns (no risk-free rate).
    """
    t = trades if side is None else [x for x in trades if x["side"] == side]
    if not t:
        return {"n": 0, "wr": 0, "pf": 0, "pnl": 0, "dd": 0, "sharpe": 0, "calmar": 0}

    # Account-return %: what each trade earned as % of capital at entry
    acct_returns = np.array([
        (x["pnl_abs"] / x["capital_at_entry"]) * 100 if x["capital_at_entry"] > 0 else 0.0
        for x in t
    ])
    wins = acct_returns > 0
    n = len(acct_returns)
    wr = float(wins.mean()) * 100
    gw = float(acct_returns[wins].sum()) if wins.any() else 0.0
    gl = float(-acct_returns[~wins].sum()) if (~wins).any() else 0.0
    pf = gw / gl if gl > 0 else float("inf")
    total = float(acct_returns.sum())

    cum = np.cumsum(acct_returns)
    peak = np.maximum.accumulate(cum)
    dd = float((cum - peak).min()) if len(cum) > 0 else 0.0

    # Sharpe: mean / stddev of per-trade returns. Higher = better risk-adjusted return.
    mean_ret = float(acct_returns.mean())
    std_ret = float(acct_returns.std(ddof=1)) if n > 1 else 0.0
    sharpe = (mean_ret / std_ret) if std_ret > 0 else 0.0

    # Calmar: total return / max drawdown. Higher = more return per unit of risk.
    calmar = (total / abs(dd)) if dd < 0 else float("inf") if total > 0 else 0.0

    return {
        "n": n, "wr": round(wr, 1), "pf": round(pf, 2),
        "pnl": round(total, 1), "dd": round(dd, 1),
        "sharpe": round(sharpe, 3), "calmar": round(calmar, 2),
    }


def run_variant(name: str, cfg: BacktestConfig, data: dict[str, Any]) -> dict[str, Any]:
    """Run one simulation variant and return summary metrics."""
    t0 = time.time()
    trades = run_simulation(
        df_1h=data["df_1h"],
        feat_4h=data["feat_4h"], feat_2h=data["feat_2h"],
        ind_4h=data["ind_4h"], ind_2h=data["ind_2h"],
        df_4h=data["df_4h"], df_2h=data["df_2h"],
        daily_feat=data["daily_feat"],
        model=data["model"],
        cfg=cfg,
    )
    dt = time.time() - t0

    combined = summarize(trades)
    long_s = summarize(trades, "long")
    short_s = summarize(trades, "short")

    return {
        "variant": name,
        "runtime_sec": round(dt, 1),
        "config": asdict(cfg),
        "combined": combined,
        "long": long_s,
        "short": short_s,
    }


def print_table(exp_name: str, results: list[dict[str, Any]], baseline_name: str = "baseline") -> None:
    """Print side-by-side comparison table with risk-adjusted metrics."""
    baseline = next((r for r in results if r["variant"] == baseline_name), results[0])
    print()
    print("=" * 120)
    print(f"EXPERIMENT: {exp_name}")
    print("=" * 120)
    print(f"{'Variant':<28} {'N':>5} {'WR':>6} {'PF':>6} {'PnL':>9} {'DD':>7} {'Sharpe':>7} {'Calmar':>7} {'dPnL':>8} {'dSharpe':>8}")
    print("-" * 120)
    for r in results:
        c = r["combined"]
        dpnl = c["pnl"] - baseline["combined"]["pnl"]
        dsh = c["sharpe"] - baseline["combined"]["sharpe"]
        # WIN if PnL>= baseline AND sharpe > baseline AND drawdown not much worse
        is_win = (r["variant"] != baseline_name and dpnl >= 0
                  and dsh > 0 and c["dd"] >= baseline["combined"]["dd"] - 1.5)
        marker = " WIN" if is_win else ""
        print(
            f"{r['variant']:<28} {c['n']:>5} {c['wr']:>5.1f}% {c['pf']:>6.2f} "
            f"{c['pnl']:>+8.1f}% {c['dd']:>+6.1f}% {c['sharpe']:>7.3f} {c['calmar']:>7.2f} "
            f"{dpnl:>+7.1f}% {dsh:>+8.3f}{marker}"
        )
    print()


# ── EXPERIMENT A: SHORT SL/TP geometry ──

def exp_a_short_sltp(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test ATR-based SL/TP for SHORT vs the fixed 3%/6% baseline."""
    variants = [
        ("baseline", BacktestConfig(**base_kwargs)),
        ("short_atr_2x4", BacktestConfig(**base_kwargs, short_use_atr=True,
                                         short_sl_atr_mult=2.0, short_tp_atr_mult=4.0)),
        ("short_atr_2x6", BacktestConfig(**base_kwargs, short_use_atr=True,
                                         short_sl_atr_mult=2.0, short_tp_atr_mult=6.0)),
        ("short_atr_2.5x5", BacktestConfig(**base_kwargs, short_use_atr=True,
                                           short_sl_atr_mult=2.5, short_tp_atr_mult=5.0)),
        ("short_atr_3x6", BacktestConfig(**base_kwargs, short_use_atr=True,
                                         short_sl_atr_mult=3.0, short_tp_atr_mult=6.0)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("A - SHORT SL/TP geometry (ATR vs fixed 3%/6%)", results)
    return {"experiment": "A_short_sltp", "results": results}


# ── EXPERIMENT B: ML confidence cap ──

def exp_b_conf_cap(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test ML risk multiplier cap variants."""
    variants = [
        ("cap_1.0_flat", BacktestConfig(**base_kwargs, ml_max_risk_mult=1.0)),
        ("cap_1.2", BacktestConfig(**base_kwargs, ml_max_risk_mult=1.2)),
        ("baseline", BacktestConfig(**base_kwargs)),  # 1.5
        ("cap_1.8", BacktestConfig(**base_kwargs, ml_max_risk_mult=1.8)),
        ("cap_2.0", BacktestConfig(**base_kwargs, ml_max_risk_mult=2.0)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("B - ML confidence cap (baseline = 1.5×)", results)
    return {"experiment": "B_conf_cap", "results": results}


# ── EXPERIMENT C: Threshold sweep ──

def exp_c_thresholds(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test LONG and SHORT thresholds independently and combined."""
    variants = [
        ("baseline", BacktestConfig(**base_kwargs)),
        # LONG sweeps (SHORT fixed at 0.50)
        ("L0.52", BacktestConfig(**base_kwargs, long_threshold_override=0.52)),
        ("L0.58", BacktestConfig(**base_kwargs, long_threshold_override=0.58)),
        ("L0.60", BacktestConfig(**base_kwargs, long_threshold_override=0.60)),
        # SHORT sweeps (LONG fixed at 0.55)
        ("S0.48", BacktestConfig(**base_kwargs, short_threshold_override=0.48)),
        ("S0.52", BacktestConfig(**base_kwargs, short_threshold_override=0.52)),
        ("S0.55", BacktestConfig(**base_kwargs, short_threshold_override=0.55)),
        # Combined high-confidence variants
        ("L0.58_S0.52", BacktestConfig(**base_kwargs,
                                        long_threshold_override=0.58,
                                        short_threshold_override=0.52)),
        ("L0.60_S0.55", BacktestConfig(**base_kwargs,
                                        long_threshold_override=0.60,
                                        short_threshold_override=0.55)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("C - Threshold sweep (baseline = L0.55 / S0.50)", results)
    return {"experiment": "C_thresholds", "results": results}


# ── EXPERIMENT D: Continuous vol-scale sizing ──

def exp_d_vol_scale(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test continuous sizing vs discrete 5-tier."""
    variants = [
        ("baseline_tiered", BacktestConfig(**base_kwargs, vol_scale_mode="tiered")),
        # Continuous variants with different bases
        ("cont_base2_clamp1-3", BacktestConfig(**base_kwargs, vol_scale_mode="continuous",
                                                vol_scale_base_risk=0.02,
                                                vol_scale_min_risk=0.01,
                                                vol_scale_max_risk=0.03)),
        ("cont_base2.5_clamp1-3.5", BacktestConfig(**base_kwargs, vol_scale_mode="continuous",
                                                    vol_scale_base_risk=0.025,
                                                    vol_scale_min_risk=0.01,
                                                    vol_scale_max_risk=0.035)),
        ("cont_base2_clamp0.5-4", BacktestConfig(**base_kwargs, vol_scale_mode="continuous",
                                                  vol_scale_base_risk=0.02,
                                                  vol_scale_min_risk=0.005,
                                                  vol_scale_max_risk=0.04)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("D - Vol-scale sizing (continuous vs tiered)", results, baseline_name="baseline_tiered")
    return {"experiment": "D_vol_scale", "results": results}


# ── EXPERIMENT J: Final head-to-head (my recommendation vs web Claude's) ──

def exp_j_final(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Head-to-head of the top candidate configs at multiple slippage levels."""
    configs = [
        ("baseline_v2.1.0", BacktestConfig(**base_kwargs)),
        ("B_L0.55_S0.50_cap2.0", BacktestConfig(**base_kwargs, ml_max_risk_mult=2.0)),
        ("web_L0.56_S0.50_cap2.0", BacktestConfig(**base_kwargs,
                                                    long_threshold_override=0.56,
                                                    ml_max_risk_mult=2.0)),
        ("web_L0.60_S0.50_cap2.0", BacktestConfig(**base_kwargs,
                                                    long_threshold_override=0.60,
                                                    ml_max_risk_mult=2.0)),
        ("mine_L0.62_S0.62_cap2.0", BacktestConfig(**base_kwargs,
                                                     long_threshold_override=0.62,
                                                     short_threshold_override=0.62,
                                                     ml_max_risk_mult=2.0)),
    ]
    results = [run_variant(n, c, data) for n, c in configs]
    print_table("J - Head-to-head final candidates", results, baseline_name="baseline_v2.1.0")
    return {"experiment": "J_final", "results": results}


# ── EXPERIMENT K: Max hold sweep (align with ML labeling horizon) ──

def exp_k_max_hold(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test reducing max_hold from 12 candles to match the ML training horizon.

    Hypothesis: ML model was trained predicting outcome at LONG=6 / SHORT=8 bars,
    but production holds up to 12 bars. Aligning max_hold with training horizon
    might improve PnL/Sharpe by closing trades when the model's prediction window
    expires (rather than waiting for SL/TP that may never come).

    Variants test 12 (baseline), 10, 8, 6 bars + asymmetric matching training horizon.
    """
    # 1 candle hours: LONG=4, SHORT=2
    variants = [
        ("baseline_L48_S24", BacktestConfig(**base_kwargs)),  # 12/12
        ("L40_S20_10bars", BacktestConfig(**base_kwargs,
                                            long_max_hold_hours=40,
                                            short_max_hold_hours=20)),
        ("L32_S16_8bars", BacktestConfig(**base_kwargs,
                                           long_max_hold_hours=32,
                                           short_max_hold_hours=16)),
        ("L24_S12_6bars", BacktestConfig(**base_kwargs,
                                           long_max_hold_hours=24,
                                           short_max_hold_hours=12)),
        # Match training horizon exactly: LONG=6 (24H), SHORT=8 (16H)
        ("training_horizon_L6_S8", BacktestConfig(**base_kwargs,
                                                    long_max_hold_hours=24,
                                                    short_max_hold_hours=16)),
        # Asymmetric: keep LONG longer, shorten SHORT
        ("L48_S16_asym", BacktestConfig(**base_kwargs,
                                          long_max_hold_hours=48,
                                          short_max_hold_hours=16)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("K - Max hold sweep (align with ML labeling horizon)", results,
                baseline_name="baseline_L48_S24")
    return {"experiment": "K_max_hold", "results": results}


# ── EXPERIMENT M: Custom L0.58 / S0.54 test (user-requested specific combo) ──

def exp_m_custom(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Test the specific user-requested combination L=0.58 / S=0.54 vs neighboring
    combinations, on top of v6.1 defaults (cap 2.0, hold 6/8)."""
    variants = [
        ("baseline_v6.1_L0.55_S0.50", BacktestConfig(**base_kwargs)),
        # Neighboring combos for context
        ("L0.58_S0.50", BacktestConfig(**base_kwargs, long_threshold_override=0.58)),
        ("L0.55_S0.54", BacktestConfig(**base_kwargs, short_threshold_override=0.54)),
        # ⭐ The requested combo
        ("L0.58_S0.54_REQUESTED", BacktestConfig(**base_kwargs,
                                                    long_threshold_override=0.58,
                                                    short_threshold_override=0.54)),
        # Alternatives for context
        ("L0.58_S0.55", BacktestConfig(**base_kwargs,
                                          long_threshold_override=0.58,
                                          short_threshold_override=0.55)),
        ("L0.58_S0.56", BacktestConfig(**base_kwargs,
                                          long_threshold_override=0.58,
                                          short_threshold_override=0.56)),
        ("L0.58_S0.58", BacktestConfig(**base_kwargs,
                                          long_threshold_override=0.58,
                                          short_threshold_override=0.58)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("M - Custom combo L0.58 / S0.54 (requested)", results,
                baseline_name="baseline_v6.1_L0.55_S0.50")
    return {"experiment": "M_custom", "results": results}


# ── EXPERIMENT L: Interaction between cap 2.0 and max_hold 6/8 (v6.1 validation) ──

def exp_l_v61_validation(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Isolate the interaction between the two v6.1 changes.

    The full combo (cap 2.0 + hold 6/8) showed unexpectedly high drawdown (-19.6%)
    even though each change in isolation was better than baseline. This sweep
    tries to find the sweet spot between them.
    """
    # NOTE: BacktestConfig's defaults are now v6.1 (cap=2.0, hold 6/8)
    # Override to test different combinations.
    variants = [
        # True v2.1.0 baseline (everything reverted)
        ("v2.1.0_baseline",
         BacktestConfig(**base_kwargs,
                         ml_max_risk_mult=1.5,
                         long_max_hold_hours=48,
                         short_max_hold_hours=24)),
        # Only cap 2.0, keep max hold 12/12
        ("cap2.0_hold12",
         BacktestConfig(**base_kwargs,
                         ml_max_risk_mult=2.0,
                         long_max_hold_hours=48,
                         short_max_hold_hours=24)),
        # Only max hold 6/8, keep cap 1.5
        ("cap1.5_hold6-8",
         BacktestConfig(**base_kwargs,
                         ml_max_risk_mult=1.5,
                         long_max_hold_hours=24,
                         short_max_hold_hours=16)),
        # Combined v6.1 (defaults)
        ("v6.1_cap2.0_hold6-8",
         BacktestConfig(**base_kwargs)),
        # Intermediate cap 1.8 + hold 6/8
        ("cap1.8_hold6-8",
         BacktestConfig(**base_kwargs, ml_max_risk_mult=1.8)),
        # Asymmetric: cap 2.0 but keep LONG hold at 12 (since LONG drives the DD)
        ("cap2.0_asymL12_S8",
         BacktestConfig(**base_kwargs,
                         long_max_hold_hours=48,
                         short_max_hold_hours=16)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("L - v6.1 interaction: cap 2.0 × max_hold 6/8", results,
                baseline_name="v2.1.0_baseline")

    # Per-engine breakdown — important since the DD comes from LONG
    print("\n  PER-ENGINE DRAWDOWN:")
    print(f"  {'Variant':<26} {'LONG DD':>10} {'LONG PnL':>12} {'SHORT DD':>10} {'SHORT PnL':>12}")
    print(f"  {'-'*26} {'-'*10} {'-'*12} {'-'*10} {'-'*12}")
    for r in results:
        L, S = r["long"], r["short"]
        print(f"  {r['variant']:<26} {L['dd']:>9.1f}% {L['pnl']:>+11.1f}% {S['dd']:>9.1f}% {S['pnl']:>+11.1f}%")

    return {"experiment": "L_v61_validation", "results": results}


# ── EXPERIMENT I: Reconcile with ml/ pipeline (disable engine restrictions) ──

def exp_i_reconcile(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Validate that the backtester matches ml/train_model.py numbers when
    engine restrictions (cooldowns, consumed, loss pause) are disabled.

    Expected: SHORT baseline trade count should converge to ~3,400 (matching
    exp1_threshold_sweep.json) when restrictions are off. This proves the
    difference between the two analyses is the engine layer, not the ML.
    """
    variants = [
        ("production_engine", BacktestConfig(**base_kwargs)),
        ("no_cooldowns", BacktestConfig(**base_kwargs, disable_cooldowns=True)),
        ("no_consumed", BacktestConfig(**base_kwargs, disable_consumed=True)),
        ("no_loss_pause", BacktestConfig(**base_kwargs, disable_loss_pause=True)),
        ("all_disabled", BacktestConfig(**base_kwargs,
                                         disable_cooldowns=True,
                                         disable_consumed=True,
                                         disable_loss_pause=True)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("I - Reconciliation: engine restrictions vs pure ML pipeline", results,
                baseline_name="production_engine")

    # Show per-side detail so the trade count divergence is explicit
    print("\nPER-SIDE DETAIL:")
    print(f"{'Variant':<24} {'LONG n':>8} {'LONG WR':>9} {'LONG PnL':>10} {'SHORT n':>8} {'SHORT WR':>9} {'SHORT PnL':>10}")
    print("-" * 85)
    for r in results:
        L, S = r["long"], r["short"]
        print(f"{r['variant']:<24} {L['n']:>8} {L['wr']:>8.1f}% {L['pnl']:>+9.1f}% {S['n']:>8} {S['wr']:>8.1f}% {S['pnl']:>+9.1f}%")
    return {"experiment": "I_reconcile", "results": results}


# ── EXPERIMENT G: LONG threshold deep sweep (check over-filtering) ──

def exp_g_long_deep(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Fine-grained sweep of LONG threshold to find the optimal point."""
    variants = [
        ("L0.55_baseline", BacktestConfig(**base_kwargs)),
        ("L0.57", BacktestConfig(**base_kwargs, long_threshold_override=0.57)),
        ("L0.58", BacktestConfig(**base_kwargs, long_threshold_override=0.58)),
        ("L0.60", BacktestConfig(**base_kwargs, long_threshold_override=0.60)),
        ("L0.62", BacktestConfig(**base_kwargs, long_threshold_override=0.62)),
        ("L0.64", BacktestConfig(**base_kwargs, long_threshold_override=0.64)),
        ("L0.66", BacktestConfig(**base_kwargs, long_threshold_override=0.66)),
        ("L0.68", BacktestConfig(**base_kwargs, long_threshold_override=0.68)),
        ("L0.70", BacktestConfig(**base_kwargs, long_threshold_override=0.70)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("G - LONG threshold deep sweep (over-filtering check)", results, baseline_name="L0.55_baseline")
    return {"experiment": "G_long_deep", "results": results}


# ── EXPERIMENT H: Combined threshold grid (LONG × SHORT) ──

def exp_h_grid(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Grid sweep over LONG × SHORT threshold combinations to find the sweet spot."""
    long_thresholds = [0.55, 0.58, 0.60, 0.62, 0.64]
    short_thresholds = [0.50, 0.55, 0.58, 0.60, 0.62]

    variants = []
    for L in long_thresholds:
        for S in short_thresholds:
            label_L = "base" if L == 0.55 else f"{L:.2f}"
            label_S = "base" if S == 0.50 else f"{S:.2f}"
            name = f"L{label_L}_S{label_S}"
            if L == 0.55 and S == 0.50:
                name = "baseline"
            variants.append((
                name,
                BacktestConfig(**base_kwargs,
                               long_threshold_override=L if L != 0.55 else None,
                               short_threshold_override=S if S != 0.50 else None),
            ))

    results = [run_variant(n, c, data) for n, c in variants]
    print_table("H - Threshold grid (LONG x SHORT, 5x5)", results)

    # Also print a grid view of Sharpe and PnL
    print("\nSHARPE GRID (higher = better):")
    print(f"{'':<10}", end="")
    for S in short_thresholds:
        print(f"S{S:>5.2f}", end=" ")
    print()
    for L in long_thresholds:
        print(f"L{L:<5.2f}  ", end="")
        for S in short_thresholds:
            match = next((r for r in results
                          if (r["config"]["long_threshold_override"] or 0.55) == L
                          and (r["config"]["short_threshold_override"] or 0.50) == S), None)
            if match:
                print(f"{match['combined']['sharpe']:>6.3f}", end=" ")
        print()

    print("\nPnL GRID (higher = better):")
    print(f"{'':<10}", end="")
    for S in short_thresholds:
        print(f"S{S:>5.2f}", end=" ")
    print()
    for L in long_thresholds:
        print(f"L{L:<5.2f}  ", end="")
        for S in short_thresholds:
            match = next((r for r in results
                          if (r["config"]["long_threshold_override"] or 0.55) == L
                          and (r["config"]["short_threshold_override"] or 0.50) == S), None)
            if match:
                print(f"{match['combined']['pnl']:>6.0f}", end=" ")
        print()

    print("\nDRAWDOWN GRID (closer to 0 = better):")
    print(f"{'':<10}", end="")
    for S in short_thresholds:
        print(f"S{S:>5.2f}", end=" ")
    print()
    for L in long_thresholds:
        print(f"L{L:<5.2f}  ", end="")
        for S in short_thresholds:
            match = next((r for r in results
                          if (r["config"]["long_threshold_override"] or 0.55) == L
                          and (r["config"]["short_threshold_override"] or 0.50) == S), None)
            if match:
                print(f"{match['combined']['dd']:>6.1f}", end=" ")
        print()
    print()

    # Top 5 by Sharpe
    print("\nTOP 5 BY SHARPE RATIO:")
    ranked = sorted(results, key=lambda r: r["combined"]["sharpe"], reverse=True)[:5]
    for r in ranked:
        c = r["combined"]
        print(f"  {r['variant']:<25} Sharpe={c['sharpe']:.3f}  PnL={c['pnl']:+.0f}%  PF={c['pf']:.2f}  DD={c['dd']:.1f}%  N={c['n']}")

    # Top 5 by Calmar (PnL/DD)
    print("\nTOP 5 BY CALMAR RATIO (return/risk):")
    ranked = sorted(results, key=lambda r: r["combined"]["calmar"], reverse=True)[:5]
    for r in ranked:
        c = r["combined"]
        print(f"  {r['variant']:<25} Calmar={c['calmar']:.2f}  PnL={c['pnl']:+.0f}%  PF={c['pf']:.2f}  DD={c['dd']:.1f}%  N={c['n']}")

    return {"experiment": "H_grid", "results": results}


# ── EXPERIMENT F: SHORT threshold deep sweep (check over-filtering) ──

def exp_f_short_deep(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Fine-grained sweep of SHORT threshold to find the optimal point."""
    variants = [
        ("S0.50_baseline", BacktestConfig(**base_kwargs)),
        ("S0.52", BacktestConfig(**base_kwargs, short_threshold_override=0.52)),
        ("S0.54", BacktestConfig(**base_kwargs, short_threshold_override=0.54)),
        ("S0.55", BacktestConfig(**base_kwargs, short_threshold_override=0.55)),
        ("S0.56", BacktestConfig(**base_kwargs, short_threshold_override=0.56)),
        ("S0.58", BacktestConfig(**base_kwargs, short_threshold_override=0.58)),
        ("S0.60", BacktestConfig(**base_kwargs, short_threshold_override=0.60)),
        ("S0.62", BacktestConfig(**base_kwargs, short_threshold_override=0.62)),
        ("S0.65", BacktestConfig(**base_kwargs, short_threshold_override=0.65)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("F - SHORT threshold deep sweep (over-filtering check)", results, baseline_name="S0.50_baseline")
    return {"experiment": "F_short_deep", "results": results}


# ── EXPERIMENT E: Combined winners (threshold + cap) ──

def exp_e_combined(data: dict[str, Any], base_kwargs: dict[str, Any]) -> dict[str, Any]:
    """Combine winners from C (thresholds) and B (cap 2.0). Check additivity."""
    variants = [
        ("baseline", BacktestConfig(**base_kwargs)),
        ("C_only_L0.60_S0.55", BacktestConfig(**base_kwargs,
                                               long_threshold_override=0.60,
                                               short_threshold_override=0.55)),
        ("B_only_cap2.0", BacktestConfig(**base_kwargs, ml_max_risk_mult=2.0)),
        ("C+B_combined", BacktestConfig(**base_kwargs,
                                         long_threshold_override=0.60,
                                         short_threshold_override=0.55,
                                         ml_max_risk_mult=2.0)),
        ("C+B_cap1.8", BacktestConfig(**base_kwargs,
                                       long_threshold_override=0.60,
                                       short_threshold_override=0.55,
                                       ml_max_risk_mult=1.8)),
    ]
    results = [run_variant(n, c, data) for n, c in variants]
    print_table("E - Combined winners (threshold + cap)", results)
    return {"experiment": "E_combined", "results": results}


# ── Main runner ──

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exp", choices=["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "all"], default="all")
    parser.add_argument("--compound", action="store_true", help="Enable compounding (default: fixed)")
    parser.add_argument("--slippage", type=float, default=0.0, help="bps")
    args = parser.parse_args()

    base_kwargs = {
        "capital": 10_000.0,
        "fee_rt": 0.0012,
        "slippage_bps": args.slippage,
        "compound": args.compound,
    }

    data = load_data()

    all_reports: dict[str, Any] = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "base_config": base_kwargs,
        "experiments": {},
    }

    exp_map = {
        "A": exp_a_short_sltp,
        "B": exp_b_conf_cap,
        "C": exp_c_thresholds,
        "D": exp_d_vol_scale,
        "E": exp_e_combined,
        "F": exp_f_short_deep,
        "G": exp_g_long_deep,
        "H": exp_h_grid,
        "I": exp_i_reconcile,
        "J": exp_j_final,
        "K": exp_k_max_hold,
        "L": exp_l_v61_validation,
        "M": exp_m_custom,
    }

    to_run = list("ABCDEFGHIJKLM") if args.exp == "all" else [args.exp]
    for exp_id in to_run:
        report = exp_map[exp_id](data, base_kwargs)
        all_reports["experiments"][exp_id] = report
        out = REPORTS_DIR / f"exp{exp_id}.json"
        out.write_text(json.dumps(report, indent=2))
        print(f"[write] {out}")

    # Cross-experiment summary
    summary_out = REPORTS_DIR / "summary.json"
    summary_out.write_text(json.dumps(all_reports, indent=2))
    print(f"\n[write] {summary_out}")

    return 0


if __name__ == "__main__":
    sys.exit(main())

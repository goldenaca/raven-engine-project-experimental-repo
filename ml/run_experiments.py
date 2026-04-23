"""
Orchestrator for the A-H meta-labeler experiment battery.

Each experiment:
    1. Optionally trains a model to ml/models/experiments/model_<id>.json
       (or reuses a baseline model if training knobs are default).
    2. Runs the full simulator backtest with per-experiment BacktestConfig flags.
    3. Appends a row to ml/results/experiments_<date>.csv.

The baseline model (v2.1.2, current production) is trained ONCE and reused by
any experiment that doesn't change training knobs. This keeps the wall-clock
under ~10 min for the full battery.

Usage:
    python run_experiments.py --only baseline,A_purged,B_weights
    python run_experiments.py --all
    python run_experiments.py --list                # list experiments and exit
"""
from __future__ import annotations

import argparse
import csv
import json
import subprocess
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
MODELS_DIR = ROOT / "models" / "experiments"
RESULTS_DIR = ROOT / "results"
SUMMARIES_DIR = RESULTS_DIR / "summaries"

MODELS_DIR.mkdir(parents=True, exist_ok=True)
RESULTS_DIR.mkdir(parents=True, exist_ok=True)
SUMMARIES_DIR.mkdir(parents=True, exist_ok=True)


@dataclass
class Experiment:
    id: str
    description: str
    train_args: dict[str, Any] = field(default_factory=dict)
    backtest_cfg: dict[str, Any] = field(default_factory=dict)
    reuses_baseline_model: bool = False
    reuses_exp_model: str | None = None  # id of another experiment's model
    train_script: str = "train_model.py"  # override for Exp G (train_xgb.py)


# ── Experiment definitions ────────────────────────────────────────────────

EXPERIMENTS: list[Experiment] = [
    # Baseline: current v2.1.2 config
    Experiment(
        id="baseline",
        description="v2.1.2 baseline: tss CV, no sample weights, L2, RSI filter, linear sizing, SHORT fixed %",
        train_args={},  # all defaults
    ),

    # ── Phase 1: training-time experiments ──
    Experiment(
        id="A_purged",
        description="Exp A: Purged K-Fold + embargo 1% (AFML-style CV)",
        train_args={"cv": "purged", "embargo_pct": 0.01},
    ),
    Experiment(
        id="B_weights",
        description="Exp B: Uniqueness sample weights (AFML Chapter 4)",
        train_args={"weights": "uniq"},
    ),
    Experiment(
        id="C_l1",
        description="Exp C: L1 Lasso penalty (feature pruning via regularization)",
        train_args={"penalty": "l1", "C": 0.1},
    ),

    # ── Phase 2: inference-time experiments (reuse baseline model) ──
    Experiment(
        id="D_no_rsi_filter",
        description="Exp D: Remove Daily RSI pre-filter (reuses baseline model)",
        train_args={"skip_rsi_filter": True},  # D needs retrain because labels change
        backtest_cfg={"disable_daily_rsi_filter": True},
    ),
    Experiment(
        id="E_afml_sizing",
        description="Exp E: AFML CDF bet sizing (reuses baseline model)",
        reuses_baseline_model=True,
        backtest_cfg={"sizing_mode": "afml"},
    ),

    # Exp F: SHORT vol-adaptive SL/TP — grid sweep
    Experiment(
        id="F_short_atr_2.0_4.0",
        description="Exp F: SHORT ATR SL=2.0 TP=4.0 (R:R 2.0)",
        reuses_baseline_model=True,
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 2.0, "short_tp_atr_mult": 4.0},
    ),
    Experiment(
        id="F_short_atr_2.5_5.0",
        description="Exp F: SHORT ATR SL=2.5 TP=5.0 (R:R 2.0)",
        reuses_baseline_model=True,
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 2.5, "short_tp_atr_mult": 5.0},
    ),
    Experiment(
        id="F_short_atr_3.0_6.0",
        description="Exp F: SHORT ATR SL=3.0 TP=6.0 (R:R 2.0)",
        reuses_baseline_model=True,
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 3.0, "short_tp_atr_mult": 6.0},
    ),
    Experiment(
        id="F_short_atr_2.0_6.0",
        description="Exp F: SHORT ATR SL=2.0 TP=6.0 (R:R 3.0)",
        reuses_baseline_model=True,
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 2.0, "short_tp_atr_mult": 6.0},
    ),
    Experiment(
        id="F_short_atr_2.0_8.0",
        description="Exp F: SHORT ATR SL=2.0 TP=8.0 (matches LONG, R:R 4.0)",
        reuses_baseline_model=True,
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 2.0, "short_tp_atr_mult": 8.0},
    ),

    # ── Phase 3: combinations (training-time) ──
    Experiment(
        id="AB_purged_weights",
        description="A+B combined: Purged K-Fold + uniqueness weights",
        train_args={"cv": "purged", "weights": "uniq"},
    ),
    Experiment(
        id="ABC_all_training",
        description="A+B+C stacked: Purged + weights + L1",
        train_args={"cv": "purged", "weights": "uniq", "penalty": "l1"},
    ),

    # ── Combos that mix winners from Phase 1 with inference-time toggles ──
    Experiment(
        id="ABC_plus_afml",
        description="ABC training + AFML CDF sizing (stacking Phase 1 winner with Exp E)",
        train_args={"cv": "purged", "weights": "uniq", "penalty": "l1"},
        backtest_cfg={"sizing_mode": "afml"},
        reuses_exp_model="ABC_all_training",
    ),
    Experiment(
        id="B_plus_afml",
        description="B training + AFML sizing (weights + AFML)",
        train_args={"weights": "uniq"},
        backtest_cfg={"sizing_mode": "afml"},
        reuses_exp_model="B_weights",
    ),
    Experiment(
        id="ABC_plus_F20_80",
        description="ABC training + SHORT ATR 2.0/8.0 (best PnL F variant)",
        backtest_cfg={"short_use_atr": True, "short_sl_atr_mult": 2.0, "short_tp_atr_mult": 8.0},
        reuses_exp_model="ABC_all_training",
    ),

    # ── Exp G: XGBoost ──
    Experiment(
        id="G_xgb",
        description="Exp G: XGBoost (non-linear tree ensemble)",
        train_args={},  # XGB script has no extra flags
        train_script="train_xgb.py",
    ),

    # ── Exp H: CUSUM event filter ──
    Experiment(
        id="H_cusum_0.005",
        description="Exp H: CUSUM filter on log-returns, h=0.5%",
        train_args={"cusum_h": 0.005},
    ),
    Experiment(
        id="H_cusum_0.010",
        description="Exp H: CUSUM filter on log-returns, h=1.0%",
        train_args={"cusum_h": 0.010},
    ),
    Experiment(
        id="H_cusum_0.015",
        description="Exp H: CUSUM filter on log-returns, h=1.5%",
        train_args={"cusum_h": 0.015},
    ),

    # ── Additional combos ──
    Experiment(
        id="ABC_plus_H005",
        description="ABC training + CUSUM h=0.5%: Phase 1 + event filter",
        train_args={"cv": "purged", "weights": "uniq", "penalty": "l1", "cusum_h": 0.005},
    ),
    Experiment(
        id="ABC_plus_H010",
        description="ABC training + CUSUM h=1.0%",
        train_args={"cv": "purged", "weights": "uniq", "penalty": "l1", "cusum_h": 0.010},
    ),
    Experiment(
        id="B_plus_H005",
        description="B weights + CUSUM h=0.5%: minimal stack",
        train_args={"weights": "uniq", "cusum_h": 0.005},
    ),
]


# ── Runner helpers ────────────────────────────────────────────────────────

def _train(exp: Experiment, model_path: Path) -> float:
    """Train a model for this experiment. Returns elapsed seconds."""
    if model_path.exists():
        print(f"[train {exp.id}] already exists at {model_path}, skipping")
        return 0.0
    script = ROOT / exp.train_script
    cmd = [sys.executable, str(script),
           "--output", str(model_path),
           "--version", "2.2.0-exp",
           "--exp-id", exp.id]
    for k, v in exp.train_args.items():
        flag = "--" + k.replace("_", "-")
        if isinstance(v, bool):
            if v:
                cmd.append(flag)
        else:
            cmd += [flag, str(v)]
    print(f"[train {exp.id}] $ {' '.join(cmd)}")
    t0 = time.time()
    res = subprocess.run(cmd, cwd=ROOT, text=True)
    elapsed = time.time() - t0
    if res.returncode != 0:
        raise RuntimeError(f"Training failed for {exp.id} (rc={res.returncode})")
    print(f"[train {exp.id}] done in {elapsed:.1f}s")
    return elapsed


def _backtest(exp: Experiment, model_path: Path, summary_path: Path) -> tuple[float, dict[str, Any]]:
    """Run backtest against a model. Returns (elapsed, summary_dict)."""
    cmd = [sys.executable, str(REPO / "backtest" / "backtest.py"),
           "--model", str(model_path),
           "--summary-json-out", str(summary_path),
           "--quiet",
           "--report-out", str(SUMMARIES_DIR / f"fullreport_{exp.id}.json")]
    for k, v in exp.backtest_cfg.items():
        flag = "--" + k.replace("_", "-")
        if isinstance(v, bool):
            if v:
                cmd.append(flag)
        else:
            cmd += [flag, str(v)]
    print(f"[sim   {exp.id}] $ {' '.join(cmd)}")
    t0 = time.time()
    res = subprocess.run(cmd, cwd=REPO, text=True)
    elapsed = time.time() - t0
    if res.returncode != 0:
        raise RuntimeError(f"Backtest failed for {exp.id} (rc={res.returncode})")
    summary = json.loads(summary_path.read_text())
    print(f"[sim   {exp.id}] done in {elapsed:.1f}s")
    return elapsed, summary


def _flatten_summary(exp: Experiment, summary: dict[str, Any], train_sec: float, sim_sec: float) -> dict[str, Any]:
    """Flatten simulator summary into a single CSV row."""
    long_s = summary["long"]
    short_s = summary["short"]
    combined = summary["combined"]
    cfg = summary["config"]
    return {
        "exp_id": exp.id,
        "description": exp.description,
        # Training knobs (from metadata if present, else defaults)
        "cv": exp.train_args.get("cv", "tss"),
        "weights": exp.train_args.get("weights", "none"),
        "penalty": exp.train_args.get("penalty", "l2"),
        "skip_rsi_train": bool(exp.train_args.get("skip_rsi_filter", False)),
        # Runtime flags
        "disable_daily_rsi_filter": cfg.get("disable_daily_rsi_filter", False),
        "sizing_mode": cfg.get("sizing_mode", "linear"),
        "short_use_atr": cfg.get("short_use_atr", False),
        "short_sl_atr": cfg.get("short_sl_atr_mult", ""),
        "short_tp_atr": cfg.get("short_tp_atr_mult", ""),
        # Metrics — combined
        "n_trades": combined["n_trades"],
        "wr_pct": round(combined["wr"] * 100, 2),
        "pf": combined["pf"],
        "total_pnl_pct": combined["total_pnl_pct"],
        "max_dd_pct": combined["max_dd_pct"],
        "avg_hold_h": combined["avg_hold_hours"],
        # Metrics — LONG
        "n_long": long_s["n_trades"],
        "wr_long_pct": round(long_s["wr"] * 100, 2),
        "pf_long": long_s["pf"],
        "pnl_long_pct": long_s["total_pnl_pct"],
        "dd_long_pct": long_s["max_dd_pct"],
        # Metrics — SHORT
        "n_short": short_s["n_trades"],
        "wr_short_pct": round(short_s["wr"] * 100, 2),
        "pf_short": short_s["pf"],
        "pnl_short_pct": short_s["total_pnl_pct"],
        "dd_short_pct": short_s["max_dd_pct"],
        # Timing
        "train_sec": round(train_sec, 1),
        "sim_sec": round(sim_sec, 1),
    }


# ── Main orchestrator ──────────────────────────────────────────────────────

def run_experiment(exp: Experiment, baseline_model_path: Path, exp_models: dict[str, Path]) -> dict[str, Any]:
    """Run a single experiment end-to-end. Returns flattened result row."""
    # Resolve which model this experiment uses
    if exp.reuses_baseline_model:
        if not baseline_model_path.exists():
            raise RuntimeError(f"{exp.id} reuses baseline model but {baseline_model_path} is missing. Run 'baseline' first.")
        model_path = baseline_model_path
        train_sec = 0.0
    elif exp.reuses_exp_model:
        # Look up from in-memory dict, or fall back to expected on-disk path
        if exp.reuses_exp_model in exp_models:
            model_path = exp_models[exp.reuses_exp_model]
        else:
            candidate = MODELS_DIR / f"model_{exp.reuses_exp_model}.json"
            if not candidate.exists():
                raise RuntimeError(
                    f"{exp.id} reuses '{exp.reuses_exp_model}' but neither in-memory nor on-disk "
                    f"({candidate}). Run '{exp.reuses_exp_model}' first."
                )
            model_path = candidate
        train_sec = 0.0
    else:
        model_path = MODELS_DIR / f"model_{exp.id}.json"
        train_sec = _train(exp, model_path)
    exp_models[exp.id] = model_path

    summary_path = SUMMARIES_DIR / f"summary_{exp.id}.json"
    sim_sec, summary = _backtest(exp, model_path, summary_path)
    return _flatten_summary(exp, summary, train_sec, sim_sec)


def _cleanup_old_summaries(days: int = 7) -> None:
    """Delete fullreport_*.json and summary_*.json older than `days` days.
    Keeps ml/results/summaries from growing without bound across experiment runs.
    """
    cutoff = time.time() - days * 86400
    removed = 0
    total_bytes = 0
    for d in [SUMMARIES_DIR, RESULTS_DIR / "validation" / "summaries"]:
        if not d.exists():
            continue
        for f in d.glob("*.json"):
            if f.stat().st_mtime < cutoff:
                total_bytes += f.stat().st_size
                f.unlink()
                removed += 1
    if removed > 0:
        print(f"[cleanup] removed {removed} old summaries older than {days}d ({total_bytes / 1e6:.1f} MB freed)")
    else:
        print(f"[cleanup] no summaries older than {days}d to remove")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", type=str, default=None,
                        help="Comma-separated experiment IDs to run (default: all)")
    parser.add_argument("--all", action="store_true", help="Run all experiments")
    parser.add_argument("--list", action="store_true", help="List experiments and exit")
    parser.add_argument("--cleanup-old-summaries", action="store_true",
                        help="Before running, delete fullreport/summary JSONs older than 7 days")
    args = parser.parse_args()

    if args.cleanup_old_summaries:
        _cleanup_old_summaries(days=7)

    if args.list:
        print(f"{'id':<30} {'description'}")
        print("-" * 120)
        for e in EXPERIMENTS:
            print(f"{e.id:<30} {e.description}")
        return 0

    # Filter experiments
    if args.only:
        requested = [s.strip() for s in args.only.split(",") if s.strip()]
        to_run = [e for e in EXPERIMENTS if e.id in requested]
        missing = [r for r in requested if r not in {e.id for e in EXPERIMENTS}]
        if missing:
            print(f"[error] Unknown experiment IDs: {missing}", file=sys.stderr)
            return 1
    else:
        to_run = list(EXPERIMENTS)

    # Ensure baseline is always first (other experiments may reuse its model)
    to_run = sorted(to_run, key=lambda e: 0 if e.id == "baseline" else 1)

    date_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H%M%S")
    csv_path = RESULTS_DIR / f"experiments_{date_tag}.csv"

    rows: list[dict[str, Any]] = []
    exp_models: dict[str, Path] = {}
    baseline_model_path = MODELS_DIR / "model_baseline.json"

    t_start = time.time()
    for i, exp in enumerate(to_run, 1):
        print(f"\n{'='*80}")
        print(f"[{i}/{len(to_run)}] {exp.id}  —  {exp.description}")
        print("=" * 80)
        try:
            row = run_experiment(exp, baseline_model_path, exp_models)
            rows.append(row)
        except Exception as e:
            print(f"[error] {exp.id} failed: {e}", file=sys.stderr)
            rows.append({"exp_id": exp.id, "description": exp.description, "error": str(e)})

    # Write CSV
    if rows:
        all_keys: list[str] = []
        for r in rows:
            for k in r:
                if k not in all_keys:
                    all_keys.append(k)
        with csv_path.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=all_keys)
            w.writeheader()
            for r in rows:
                w.writerow(r)
        print(f"\n[results] {csv_path}")

    # Print compact comparison table (combined only)
    print("\n" + "=" * 110)
    print("COMPARISON TABLE (combined LONG+SHORT)")
    print("=" * 110)
    print(f"{'exp_id':<28} {'n_trades':>9} {'WR%':>6} {'PF':>6} {'PnL%':>10} {'DD%':>8} {'avg_h':>7}")
    print("-" * 110)
    baseline_row = next((r for r in rows if r.get("exp_id") == "baseline"), None)
    for r in rows:
        if "error" in r:
            print(f"{r['exp_id']:<28} ERROR: {r['error']}")
            continue
        mark = ""
        if baseline_row and r["exp_id"] != "baseline":
            try:
                if r["total_pnl_pct"] > baseline_row["total_pnl_pct"] and r["max_dd_pct"] > baseline_row["max_dd_pct"] - 2.0:
                    mark = " **"
            except (KeyError, TypeError):
                pass
        print(f"{r['exp_id']:<28} {r['n_trades']:>9} {r['wr_pct']:>6.1f} "
              f"{r['pf']:>6.2f} {r['total_pnl_pct']:>+10.1f} {r['max_dd_pct']:>+8.1f} "
              f"{r['avg_hold_h']:>7.1f}{mark}")

    print(f"\nTotal time: {time.time() - t_start:.1f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""
Research-only A/B comparison: train the meta-labeler on two data sources and
compare walk-forward OOS metrics side by side.

Data sources:
  A. ml/data/btc_1h_6years.csv       — curated CSV (appears to be Binance SPOT)
  B. ml/data/btc_1h_binance_real.csv — real Binance Futures Perpetual (live fetch)

HARD CONSTRAINT: does NOT write backend/src/ml/model.json. Only writes
ml/reports/data_source_comparison.json.

Uses the current production config (v2.1.0): LONG h_train=6 with all 29
features; SHORT h_train=8 with top-10 feature subset.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, str(Path(__file__).resolve().parent))
from train_model import (
    DAILY_RSI_LONG,
    DAILY_RSI_SHORT,
    FEATURE_NAMES,
    LONG_MAX_HOLD,
    LONG_THRESHOLD,
    SHORT_FEATURE_SUBSET,
    SHORT_MAX_HOLD,
    SHORT_THRESHOLD,
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
    label_signals,
)

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
REPORTS_DIR = ROOT / "reports"
REPORTS_DIR.mkdir(exist_ok=True)

OUT = REPORTS_DIR / "data_source_comparison.json"


def load_csv(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
    df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    return df


def train_and_score(df_labeled: pd.DataFrame, threshold: float, feature_subset: list[str] | None) -> dict[str, Any]:
    cols = feature_subset if feature_subset is not None else FEATURE_NAMES
    X = df_labeled[cols].to_numpy()
    y = df_labeled["label"].to_numpy().astype(int)
    pnl = df_labeled["pnl"].to_numpy()

    tscv = TimeSeriesSplit(n_splits=4)
    fold_rows = []
    all_pnl: list[float] = []
    all_y: list[int] = []
    all_probs: list[float] = []
    all_y_taken: list[int] = []

    for fi, (tr, te) in enumerate(tscv.split(X)):
        sc = StandardScaler().fit(X[tr])
        m = LogisticRegression(C=0.1, max_iter=1000).fit(sc.transform(X[tr]), y[tr])
        probs = m.predict_proba(sc.transform(X[te]))[:, 1]
        taken = probs >= threshold
        pt = pnl[te][taken]
        n_taken = int(taken.sum())
        wr = float(y[te][taken].mean()) if n_taken > 0 else 0.0
        gw = float(pt[pt > 0].sum())
        gl = float(-pt[pt < 0].sum())
        pf = gw / gl if gl > 0 else float("inf")
        try:
            auc = float(roc_auc_score(y[te], probs))
        except ValueError:
            auc = float("nan")
        fold_rows.append({
            "fold": fi, "n_test": int(len(te)), "n_taken": n_taken,
            "wr": round(wr, 4), "pf": round(pf, 3), "auc": round(auc, 4),
            "total_pnl": round(float(pt.sum()), 4),
        })
        all_pnl.extend(pt.tolist())
        all_y_taken.extend(y[te][taken].tolist())
        all_y.extend(y[te].tolist())
        all_probs.extend(probs.tolist())

    arr = np.array(all_pnl) if all_pnl else np.array([])
    n = int(len(arr))
    wr_c = float(np.mean(all_y_taken)) if all_y_taken else 0.0
    gw = float(arr[arr > 0].sum()) if n > 0 else 0.0
    gl = float(-arr[arr < 0].sum()) if n > 0 else 0.0
    pf_c = gw / gl if gl > 0 else float("inf")
    total = float(arr.sum()) if n > 0 else 0.0
    try:
        auc_c = float(roc_auc_score(all_y, all_probs)) if all_y else float("nan")
    except ValueError:
        auc_c = float("nan")

    return {
        "n_samples": int(len(X)),
        "features_used": list(cols),
        "folds": fold_rows,
        "combined_oos": {
            "n_taken": n,
            "wr": round(wr_c, 4),
            "pf": round(pf_c, 3),
            "total_pnl": round(total, 4),
            "auc": round(auc_c, 4),
        },
    }


def prepare(df_1h: pd.DataFrame, engine_hours: int, side: str, max_hold: int) -> pd.DataFrame:
    df_engine = build_candles(df_1h, engine_hours)
    df_daily = build_candles(df_1h, 24)
    df_daily_feat = compute_daily_features(df_daily)
    ind = compute_engine_indicators(df_engine)
    feat = build_feature_matrix(df_engine, ind, df_daily_feat)
    # label_signals uses LONG_MAX_HOLD / SHORT_MAX_HOLD from train_model — those
    # are already set to 6/8 for v2.1.0, so we can just call it.
    return label_signals(feat, ind, side)


def run_for_source(name: str, csv_path: Path) -> dict[str, Any]:
    print(f"\n=== Source: {name} ({csv_path.name}) ===")
    df_1h = load_csv(csv_path)
    print(f"  1H rows: {len(df_1h)}  span: {pd.Timestamp(df_1h['timestamp'].iloc[0], unit='ms')} -> {pd.Timestamp(df_1h['timestamp'].iloc[-1], unit='ms')}")

    long_df = prepare(df_1h, 4, "long", LONG_MAX_HOLD)
    short_df = prepare(df_1h, 2, "short", SHORT_MAX_HOLD)
    print(f"  LONG labeled samples: {len(long_df)}  positive_rate: {float(long_df['label'].mean()):.3f}")
    print(f"  SHORT labeled samples: {len(short_df)}  positive_rate: {float(short_df['label'].mean()):.3f}")

    print("  Training LONG (all 29 features, h_train=6)...")
    long_res = train_and_score(long_df, LONG_THRESHOLD, feature_subset=None)
    print("  Training SHORT (top-10 subset, h_train=8)...")
    short_res = train_and_score(short_df, SHORT_THRESHOLD, feature_subset=SHORT_FEATURE_SUBSET)

    return {
        "source_name": name,
        "csv_path": str(csv_path.name),
        "n_candles_1h": len(df_1h),
        "long": long_res,
        "short": short_res,
    }


def main() -> int:
    sources = [
        ("spot_curated", DATA_DIR / "btc_1h_6years.csv"),
        ("futures_real", DATA_DIR / "btc_1h_binance_real.csv"),
    ]
    results = [run_for_source(name, path) for name, path in sources]

    # Side-by-side summary
    print()
    print("=" * 90)
    print("SIDE-BY-SIDE COMPARISON (combined walk-forward OOS)")
    print("=" * 90)
    for engine in ["long", "short"]:
        print(f"\n{engine.upper()}:")
        header = f"{'metric':<12}"
        for r in results:
            header += f"{r['source_name']:>18}"
        header += f"{'delta':>12}"
        print(header)
        print("-" * len(header))
        metrics = results[0][engine]["combined_oos"]
        for key in ["n_taken", "wr", "pf", "total_pnl", "auc"]:
            row = f"{key:<12}"
            vals = [r[engine]["combined_oos"][key] for r in results]
            for v in vals:
                if isinstance(v, float):
                    row += f"{v:>18.4f}"
                else:
                    row += f"{v:>18}"
            delta = vals[1] - vals[0] if isinstance(vals[0], (int, float)) and isinstance(vals[1], (int, float)) else ""
            if isinstance(delta, (int, float)):
                row += f"{delta:>+12.4f}"
            else:
                row += f"{'':>12}"
            print(row)

    # Verdict per engine
    print()
    print("=" * 90)
    print("VERDICT")
    print("=" * 90)
    for engine in ["long", "short"]:
        a = results[0][engine]["combined_oos"]
        b = results[1][engine]["combined_oos"]
        auc_delta = b["auc"] - a["auc"]
        pf_delta = b["pf"] - a["pf"]
        pnl_delta_pct = (b["total_pnl"] - a["total_pnl"]) / abs(a["total_pnl"]) * 100 if a["total_pnl"] != 0 else 0
        print(f"\n{engine.upper()}: futures_real vs spot_curated")
        print(f"  AUC:         {auc_delta:+.4f}")
        print(f"  PF:          {pf_delta:+.3f}")
        print(f"  Total PnL:   {pnl_delta_pct:+.2f}%")
        if abs(auc_delta) < 0.02:
            verdict = "EQUIVALENT — futures_real matches spot_curated within AUC noise. Switch is safe for consistency."
        elif auc_delta > 0.02:
            verdict = "FUTURES_REAL WINS — switch recommended (matches the traded instrument)."
        else:
            verdict = "SPOT_CURATED WINS — keep current source (futures fetch loses quality)."
        print(f"  Verdict:     {verdict}")

    out_data = {
        "experiment": "data_source_comparison",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "config": {
            "long_max_hold": LONG_MAX_HOLD,
            "short_max_hold": SHORT_MAX_HOLD,
            "long_threshold": LONG_THRESHOLD,
            "short_threshold": SHORT_THRESHOLD,
            "short_feature_subset": SHORT_FEATURE_SUBSET,
        },
        "sources": results,
    }
    OUT.write_text(json.dumps(out_data, indent=2))
    print(f"\n[write] {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""
Exp G: XGBoost meta-labeler trainer.

Same data/features/labels as train_model.py, but fits an XGBoost classifier
instead of Logistic Regression. Produces a model.json with:
    {
      "version": ...,
      "type": "xgb",
      "engines": {
        "long":  { "type": "xgb", "feature_names": [...], "scaler_mean": [...],
                   "scaler_scale": [...], "threshold": 0.58,
                   "booster_path": "<absolute path to .ubj>" },
        "short": { ... }
      }
    }

The booster .ubj files are saved next to the model.json. `backtest/predictor.py`
detects `type=="xgb"` and loads+caches them on first prediction.

Usage:
    python train_xgb.py --output path/model_G_xgb.json
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

# Reuse pipeline
from train_model import (
    DATA_DIR,
    FEATURE_NAMES,
    LONG_THRESHOLD,
    REPORTS_DIR,
    SHORT_FEATURE_SUBSET,
    SHORT_THRESHOLD,
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
    label_signals,
)


def _load_data() -> pd.DataFrame:
    local_csv = DATA_DIR / "btc_1h_6years.csv"
    if not local_csv.exists():
        raise FileNotFoundError(f"Missing {local_csv}")
    df = pd.read_csv(local_csv)
    if "datetime" in df.columns and "timestamp" not in df.columns:
        dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
        df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    return df


def _train_xgb_engine(
    df: pd.DataFrame,
    name: str,
    feature_subset: list[str] | None,
    booster_out: Path,
) -> dict[str, Any]:
    cols = feature_subset if feature_subset is not None else FEATURE_NAMES
    X = df[cols].to_numpy()
    y = df["label"].to_numpy().astype(int)
    pnl = df["pnl"].to_numpy()

    print(f"[xgb {name}] samples={len(X)} features={len(cols)} positive_rate={y.mean():.3f}")

    tscv = TimeSeriesSplit(n_splits=4)
    fold_metrics: list[dict[str, float]] = []
    for fold, (tr, te) in enumerate(tscv.split(X)):
        sc = StandardScaler().fit(X[tr])
        clf = XGBClassifier(
            n_estimators=300, max_depth=4, learning_rate=0.05,
            reg_lambda=1.0, eval_metric="logloss",
            random_state=42, n_jobs=-1, verbosity=0,
        )
        clf.fit(sc.transform(X[tr]), y[tr])
        probs = clf.predict_proba(sc.transform(X[te]))[:, 1]
        threshold = LONG_THRESHOLD if name == "long" else SHORT_THRESHOLD
        take = probs >= threshold
        test_pnl = pnl[te]
        n_taken = int(take.sum())
        wr = float(y[te][take].mean()) if n_taken > 0 else 0.0
        gw = float(test_pnl[take & (test_pnl > 0)].sum())
        gl = float(-test_pnl[take & (test_pnl < 0)].sum())
        pf = gw / gl if gl > 0 else float("inf")
        try:
            auc = float(roc_auc_score(y[te], probs))
        except ValueError:
            auc = float("nan")
        fold_metrics.append({"fold": fold, "n_taken": n_taken, "wr": wr, "pf": pf, "auc": auc})
        print(f"[xgb {name}] fold{fold} n_taken={n_taken:>5} wr={wr:.3f} pf={pf:.2f} auc={auc:.3f}")

    # Final model on all data
    scaler = StandardScaler().fit(X)
    X_scaled = scaler.transform(X)
    clf = XGBClassifier(
        n_estimators=300, max_depth=4, learning_rate=0.05,
        reg_lambda=1.0, eval_metric="logloss",
        random_state=42, n_jobs=-1, verbosity=0,
    )
    clf.fit(X_scaled, y)

    # Save booster in ubj format (binary, fastest to load)
    booster_out.parent.mkdir(parents=True, exist_ok=True)
    clf.get_booster().save_model(str(booster_out))

    # Pad scaler to full 29-feature schema (same shape as LR model so simulator's
    # feature assembly stays identical).
    full_means = [0.0] * len(FEATURE_NAMES)
    full_scales = [1.0] * len(FEATURE_NAMES)
    for i, fname in enumerate(cols):
        full_idx = FEATURE_NAMES.index(fname)
        full_means[full_idx] = float(scaler.mean_[i])
        full_scales[full_idx] = float(scaler.scale_[i])

    cfg: dict[str, Any] = {
        "type": "xgb",
        "feature_names": FEATURE_NAMES if feature_subset is None else list(cols),
        "scaler_mean": full_means if feature_subset is None else [float(m) for m in scaler.mean_],
        "scaler_scale": full_scales if feature_subset is None else [float(s) for s in scaler.scale_],
        "threshold": LONG_THRESHOLD if name == "long" else SHORT_THRESHOLD,
        "active_features": list(cols),
        "booster_path": str(booster_out.resolve()),
    }
    # Training report
    report_path = REPORTS_DIR / f"{name}_xgb_metrics.json"
    report_path.write_text(json.dumps({
        "name": name, "model_type": "xgb",
        "feature_count": len(cols), "folds": fold_metrics,
    }, indent=2))
    return cfg


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--output", required=True, help="Output model.json path")
    p.add_argument("--version", default="2.2.0-xgb")
    p.add_argument("--exp-id", default="G_xgb")
    args = p.parse_args()

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    booster_dir = output_path.parent / f"{output_path.stem}_boosters"

    # Data
    df_1h = _load_data()
    print(f"[xgb] loaded {len(df_1h)} 1H candles")

    df_4h = build_candles(df_1h, 4)
    df_2h = build_candles(df_1h, 2)
    df_daily = build_candles(df_1h, 24)

    ind_4h = compute_engine_indicators(df_4h)
    ind_2h = compute_engine_indicators(df_2h)
    df_daily_feat = compute_daily_features(df_daily)

    feat_4h = build_feature_matrix(df_4h, ind_4h, df_daily_feat)
    feat_2h = build_feature_matrix(df_2h, ind_2h, df_daily_feat)

    long_df = label_signals(feat_4h, ind_4h, "long")
    short_df = label_signals(feat_2h, ind_2h, "short")
    print(f"[xgb] labeled long={len(long_df)} short={len(short_df)}")

    # XGB uses its OWN 29 features for LONG and top-10 subset for SHORT (like LR).
    # But because the LR model embeds zero-coef features in the JSON for backend
    # shape-compat, and XGB boosters contain trees referring to named features,
    # SHORT XGB must be trained on the 10 features it will actually see at runtime.
    long_cfg = _train_xgb_engine(long_df, "long", None, booster_dir / "long.ubj")
    short_cfg = _train_xgb_engine(short_df, "short", list(SHORT_FEATURE_SUBSET), booster_dir / "short.ubj")

    model = {
        "version": args.version,
        "type": "xgb",  # top-level flag; per-engine also has type
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "training_candles": len(df_1h),
        "engines": {"long": long_cfg, "short": short_cfg},
        "experiment_metadata": {"exp_id": args.exp_id, "model_type": "xgb"},
    }
    output_path.write_text(json.dumps(model, indent=2))
    print(f"[xgb] model -> {output_path}")
    print(f"[xgb] boosters -> {booster_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

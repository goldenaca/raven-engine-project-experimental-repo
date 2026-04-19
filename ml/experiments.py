"""
Research-only experiments on the ML meta-labeler.

HARD CONSTRAINT: does NOT write to backend/src/ml/model.json or any file under
backend/. Only writes to ml/reports/ and appends to ml/README.md's experiment
log table.

Imports helpers from train_model.py read-only. The canonical pipeline is
unchanged.

Usage:
    python experiments.py --exp 1     # threshold sweep
    python experiments.py --exp 2     # model comparison (LR vs RF vs GB vs XGB)
    python experiments.py --exp 3     # feature pruning
    python experiments.py --exp 4     # label horizon sweep
    python experiments.py --exp 5     # regime-conditional models
    python experiments.py --exp all
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import TimeSeriesSplit
from sklearn.preprocessing import StandardScaler

# Read-only imports from the canonical pipeline
from train_model import (
    DAILY_RSI_LONG,
    DAILY_RSI_SHORT,
    FEATURE_NAMES,
    LONG_THRESHOLD,
    SHORT_THRESHOLD,
    build_candles,
    build_feature_matrix,
    compute_daily_features,
    compute_engine_indicators,
    label_signals,
    simulate_long,
    simulate_short,
)

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
REPORTS_DIR = ROOT / "reports"
README_PATH = ROOT / "README.md"

REPORTS_DIR.mkdir(exist_ok=True)


# ───────────────── data loading (duplicated from train_model main) ─────────────────

def load_1h_dataset() -> pd.DataFrame:
    """Load curated 6-year 1H CSV. Fails loudly if missing (experiments require real data)."""
    local_csv = DATA_DIR / "btc_1h_6years.csv"
    if not local_csv.exists():
        raise FileNotFoundError(
            f"Missing {local_csv}. Experiments require curated real-market data."
        )
    df = pd.read_csv(local_csv)
    if "datetime" in df.columns and "timestamp" not in df.columns:
        dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
        df["timestamp"] = (
            dt.values.astype("datetime64[ns]").view("int64") // 1_000_000
        ).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df = df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)
    return df


def prepare_engine_labeled(df_1h: pd.DataFrame, hours: int, side: str) -> pd.DataFrame:
    """Returns labeled feature frame for one engine."""
    df_engine = build_candles(df_1h, hours)
    df_daily = build_candles(df_1h, 24)
    df_daily_feat = compute_daily_features(df_daily)
    ind = compute_engine_indicators(df_engine)
    feat = build_feature_matrix(df_engine, ind, df_daily_feat)
    return label_signals(feat, ind, side)


# ───────────────── walk-forward helpers ─────────────────

ModelFactory = Callable[[], Any]


def walk_forward_probs(
    X: np.ndarray, y: np.ndarray, pnl: np.ndarray, model_factory: ModelFactory, n_splits: int = 4
) -> list[dict[str, Any]]:
    tscv = TimeSeriesSplit(n_splits=n_splits)
    folds: list[dict[str, Any]] = []
    for fi, (tr, te) in enumerate(tscv.split(X)):
        sc = StandardScaler().fit(X[tr])
        m = model_factory()
        m.fit(sc.transform(X[tr]), y[tr])
        if hasattr(m, "predict_proba"):
            probs = m.predict_proba(sc.transform(X[te]))[:, 1]
        else:
            z = m.decision_function(sc.transform(X[te]))
            probs = 1.0 / (1.0 + np.exp(-z))
        folds.append({
            "fold": fi,
            "probs": probs,
            "y_test": y[te],
            "pnl_test": pnl[te],
            "n_train": int(len(tr)),
            "n_test": int(len(te)),
        })
    return folds


def metrics_at_threshold(folds: list[dict[str, Any]], threshold: float) -> dict[str, Any]:
    per_fold: list[dict[str, Any]] = []
    all_pnl_taken: list[float] = []
    all_y_taken: list[int] = []
    all_y: list[int] = []
    all_probs: list[float] = []
    for f in folds:
        taken = f["probs"] >= threshold
        yt = f["y_test"][taken]
        pt = f["pnl_test"][taken]
        n_taken = int(taken.sum())
        wr = float(yt.mean()) if n_taken > 0 else 0.0
        gw = float(pt[pt > 0].sum())
        gl = float(-pt[pt < 0].sum())
        pf = gw / gl if gl > 0 else float("inf")
        try:
            auc = float(roc_auc_score(f["y_test"], f["probs"]))
        except ValueError:
            auc = float("nan")
        per_fold.append({
            "fold": f["fold"], "n_train": f["n_train"], "n_test": f["n_test"],
            "n_taken": n_taken, "wr": round(wr, 4), "pf": round(pf, 3), "auc": round(auc, 4),
        })
        all_pnl_taken.extend(pt.tolist())
        all_y_taken.extend(yt.tolist())
        all_y.extend(f["y_test"].tolist())
        all_probs.extend(f["probs"].tolist())

    pnl_arr = np.array(all_pnl_taken) if all_pnl_taken else np.array([])
    n_c = int(len(pnl_arr))
    wr_c = float(np.mean(all_y_taken)) if all_y_taken else 0.0
    gw = float(pnl_arr[pnl_arr > 0].sum()) if n_c > 0 else 0.0
    gl = float(-pnl_arr[pnl_arr < 0].sum()) if n_c > 0 else 0.0
    pf_c = gw / gl if gl > 0 else float("inf")
    total = float(pnl_arr.sum()) if n_c > 0 else 0.0
    mean_p = float(pnl_arr.mean()) if n_c > 0 else 0.0
    std_p = float(pnl_arr.std(ddof=0)) if n_c > 1 else 0.0
    sharpe = (mean_p / std_p * np.sqrt(n_c)) if std_p > 0 else 0.0
    try:
        auc_c = float(roc_auc_score(all_y, all_probs)) if all_y else float("nan")
    except ValueError:
        auc_c = float("nan")

    return {
        "threshold": threshold,
        "n_taken": n_c,
        "wr": round(wr_c, 4),
        "pf": round(pf_c, 3),
        "total_pnl": round(total, 4),
        "sharpe_proxy": round(sharpe, 3),
        "auc_combined": round(auc_c, 4),
        "fold_metrics": per_fold,
    }


# ───────────────── experiment 1: threshold sweep ─────────────────

def exp1_threshold_sweep() -> dict[str, Any]:
    print("[exp1] Loading data...")
    df_1h = load_1h_dataset()
    long_df = prepare_engine_labeled(df_1h, 4, "long")
    short_df = prepare_engine_labeled(df_1h, 2, "short")
    print(f"[exp1] LONG samples={len(long_df)} SHORT samples={len(short_df)}")

    def run(df: pd.DataFrame, name: str, thresholds: list[float]) -> dict[str, Any]:
        X = df[FEATURE_NAMES].to_numpy()
        y = df["label"].to_numpy().astype(int)
        pnl = df["pnl"].to_numpy()
        folds = walk_forward_probs(X, y, pnl, lambda: LogisticRegression(C=0.1, max_iter=1000))
        sweep = [metrics_at_threshold(folds, t) for t in thresholds]
        baseline_t = LONG_THRESHOLD if name == "long" else SHORT_THRESHOLD
        baseline = metrics_at_threshold(folds, baseline_t)
        return {"baseline_threshold": baseline_t, "baseline": baseline, "sweep": sweep}

    long_res = run(long_df, "long", [0.50, 0.52, 0.54, 0.55, 0.56, 0.58, 0.60, 0.62, 0.65])
    short_res = run(short_df, "short", [0.45, 0.48, 0.50, 0.52, 0.55, 0.58, 0.60])

    def pick(sweep_res: dict[str, Any]) -> dict[str, Any]:
        sweep = sweep_res["sweep"]
        baseline = sweep_res["baseline"]
        valid = [r for r in sweep if r["n_taken"] >= 800]
        if not valid:
            return {"winner_threshold": baseline["threshold"], "reason": "no sweep point had >=800 trades", "promote": False}
        best = max(valid, key=lambda r: r["total_pnl"])
        if abs(baseline["total_pnl"]) < 1e-6:
            gain_pct = 0.0
        else:
            gain_pct = (best["total_pnl"] - baseline["total_pnl"]) / abs(baseline["total_pnl"]) * 100
        promote = gain_pct >= 5.0 and best["threshold"] != baseline["threshold"]
        return {
            "winner_threshold": best["threshold"],
            "baseline_threshold": baseline["threshold"],
            "total_pnl_gain_pct": round(gain_pct, 2),
            "promote": promote,
        }

    result = {
        "experiment": "exp1_threshold_sweep",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Is the current threshold (0.55 LONG / 0.50 SHORT) optimal, or does a different one improve total OOS PnL?",
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp1_threshold_sweep.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG winner t={result['decision_long']['winner_threshold']} "
        f"(+{result['decision_long'].get('total_pnl_gain_pct', 0):.1f}% vs baseline); "
        f"SHORT winner t={result['decision_short']['winner_threshold']} "
        f"(+{result['decision_short'].get('total_pnl_gain_pct', 0):.1f}%)"
    )
    print(f"[exp1] {headline}")
    print(f"[exp1] Saved -> {out}")
    append_log("exp1_threshold_sweep", "Threshold sweep", headline, out)
    return result


# ───────────────── experiment 2: model comparison ─────────────────

def exp2_model_comparison() -> dict[str, Any]:
    print("[exp2] Loading data...")
    df_1h = load_1h_dataset()
    long_df = prepare_engine_labeled(df_1h, 4, "long")
    short_df = prepare_engine_labeled(df_1h, 2, "short")

    try:
        from xgboost import XGBClassifier
        xgb_ok = True
    except ImportError:
        print("[exp2] WARNING: xgboost not installed, skipping XGB")
        xgb_ok = False

    def factories() -> dict[str, ModelFactory]:
        fs: dict[str, ModelFactory] = {
            "lr":  lambda: LogisticRegression(C=0.1, max_iter=1000),
            "rf":  lambda: RandomForestClassifier(n_estimators=200, max_depth=6, min_samples_leaf=20, random_state=42, n_jobs=-1),
            "gb":  lambda: GradientBoostingClassifier(n_estimators=200, max_depth=3, learning_rate=0.05, random_state=42),
        }
        if xgb_ok:
            fs["xgb"] = lambda: XGBClassifier(
                n_estimators=300, max_depth=4, learning_rate=0.05, reg_lambda=1.0,
                eval_metric="logloss", random_state=42, n_jobs=-1, verbosity=0,
            )
        return fs

    def run(df: pd.DataFrame, name: str, threshold: float) -> dict[str, Any]:
        X = df[FEATURE_NAMES].to_numpy()
        y = df["label"].to_numpy().astype(int)
        pnl = df["pnl"].to_numpy()
        out = {}
        for mname, mf in factories().items():
            print(f"[exp2 {name}] fitting {mname}...")
            folds = walk_forward_probs(X, y, pnl, mf)
            out[mname] = metrics_at_threshold(folds, threshold)
        return out

    long_res = run(long_df, "long", LONG_THRESHOLD)
    short_res = run(short_df, "short", SHORT_THRESHOLD)

    def pick(res: dict[str, Any]) -> dict[str, Any]:
        base = res["lr"]["auc_combined"]
        best_name, best_m = max(res.items(), key=lambda kv: kv[1]["auc_combined"])
        gain = best_m["auc_combined"] - base
        return {
            "winner": best_name,
            "auc_lr_baseline": base,
            "auc_gain_vs_lr": round(gain, 4),
            "promote": gain >= 0.03 and best_name != "lr",
        }

    result = {
        "experiment": "exp2_model_comparison",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Can tree ensembles (RF/GB/XGB) beat LR on walk-forward OOS AUC?",
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp2_model_comparison.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG best={result['decision_long']['winner']} (+{result['decision_long']['auc_gain_vs_lr']:+.3f} AUC); "
        f"SHORT best={result['decision_short']['winner']} (+{result['decision_short']['auc_gain_vs_lr']:+.3f})"
    )
    print(f"[exp2] {headline}")
    print(f"[exp2] Saved -> {out}")
    append_log("exp2_model_comparison", "Model comparison (LR/RF/GB/XGB)", headline, out)
    return result


# ───────────────── experiment 3: feature pruning ─────────────────

def exp3_feature_pruning() -> dict[str, Any]:
    print("[exp3] Loading data...")
    df_1h = load_1h_dataset()
    long_df = prepare_engine_labeled(df_1h, 4, "long")
    short_df = prepare_engine_labeled(df_1h, 2, "short")

    def run(df: pd.DataFrame, name: str, threshold: float) -> dict[str, Any]:
        X = df[FEATURE_NAMES].to_numpy()
        y = df["label"].to_numpy().astype(int)
        pnl = df["pnl"].to_numpy()

        # Rank features on full-data LR coefficients (importance = |coef| on scaled units)
        sc = StandardScaler().fit(X)
        lr = LogisticRegression(C=0.1, max_iter=1000).fit(sc.transform(X), y)
        importance = np.abs(lr.coef_[0])
        ranked = sorted(zip(FEATURE_NAMES, importance.tolist()), key=lambda kv: kv[1], reverse=True)
        ranking = [{"name": n, "importance": round(i, 5)} for n, i in ranked]

        folds_all = walk_forward_probs(X, y, pnl, lambda: LogisticRegression(C=0.1, max_iter=1000))
        baseline = metrics_at_threshold(folds_all, threshold)

        variants = []
        for vname, feats in [
            ("top10", [n for n, _ in ranked[:10]]),
            ("top15", [n for n, _ in ranked[:15]]),
            ("top20", [n for n, _ in ranked[:20]]),
            ("drop_mhist_norm", [n for n in FEATURE_NAMES if n != "mhist_norm"]),
        ]:
            idx = [FEATURE_NAMES.index(n) for n in feats]
            Xv = X[:, idx]
            folds = walk_forward_probs(Xv, y, pnl, lambda: LogisticRegression(C=0.1, max_iter=1000))
            m = metrics_at_threshold(folds, threshold)
            variants.append({"name": vname, "n_features": len(feats), "features": feats, "metrics": m})
            print(f"[exp3 {name}] {vname} (k={len(feats)}): auc={m['auc_combined']:.4f} pf={m['pf']:.2f} wr={m['wr']:.3f}")
        return {"ranking": ranking, "baseline_all29": baseline, "variants": variants}

    long_res = run(long_df, "long", LONG_THRESHOLD)
    short_res = run(short_df, "short", SHORT_THRESHOLD)

    def pick(res: dict[str, Any]) -> dict[str, Any]:
        best = max(res["variants"], key=lambda v: v["metrics"]["auc_combined"])
        gain = best["metrics"]["auc_combined"] - res["baseline_all29"]["auc_combined"]
        return {
            "winner": best["name"],
            "n_features": best["n_features"],
            "auc_gain_vs_baseline": round(gain, 4),
            "promote": gain >= -0.01,  # accept even slight regression as long as we simplify
        }

    result = {
        "experiment": "exp3_feature_pruning",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Does a smaller feature set match or beat the full 29-feature LR?",
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp3_feature_pruning.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG best={result['decision_long']['winner']} ({result['decision_long']['auc_gain_vs_baseline']:+.3f} AUC); "
        f"SHORT best={result['decision_short']['winner']} ({result['decision_short']['auc_gain_vs_baseline']:+.3f})"
    )
    print(f"[exp3] {headline}")
    print(f"[exp3] Saved -> {out}")
    append_log("exp3_feature_pruning", "Feature pruning (top10/15/20/drop mhist)", headline, out)
    return result


# ───────────────── experiment 4: label horizon sweep ─────────────────

def exp4_horizon_sweep() -> dict[str, Any]:
    print("[exp4] Loading data...")
    df_1h = load_1h_dataset()

    def relabel_and_train(side: str, hours: int, threshold: float) -> list[dict[str, Any]]:
        df_engine = build_candles(df_1h, hours)
        df_daily = build_candles(df_1h, 24)
        df_daily_feat = compute_daily_features(df_daily)
        ind = compute_engine_indicators(df_engine)
        feat = build_feature_matrix(df_engine, ind, df_daily_feat)
        c, h, l = ind["close"], ind["high"], ind["low"]
        atr14 = ind["atr14"]
        d_rsi_arr = feat["d_rsi"].to_numpy()

        results = []
        for max_hold in [6, 8, 10, 12, 14, 16, 20, 24]:
            labels = np.full(len(feat), np.nan)
            pnls = np.full(len(feat), np.nan)
            for i in range(len(feat)):
                if np.isnan(d_rsi_arr[i]):
                    continue
                if side == "long":
                    if d_rsi_arr[i] <= DAILY_RSI_LONG:
                        continue
                    pnl = simulate_long(i, c, h, l, atr14, max_hold)
                else:
                    if d_rsi_arr[i] >= DAILY_RSI_SHORT:
                        continue
                    pnl = simulate_short(i, c, h, l, max_hold)
                if np.isnan(pnl):
                    continue
                pnls[i] = pnl
                labels[i] = 1.0 if pnl > 0 else 0.0
            f2 = feat.copy()
            f2["label"] = labels
            f2["pnl"] = pnls
            labeled = f2.dropna(subset=["label"]).copy()
            labeled[FEATURE_NAMES] = labeled[FEATURE_NAMES].fillna(0.0)

            X = labeled[FEATURE_NAMES].to_numpy()
            y = labeled["label"].to_numpy().astype(int)
            pnl_arr = labeled["pnl"].to_numpy()
            folds = walk_forward_probs(X, y, pnl_arr, lambda: LogisticRegression(C=0.1, max_iter=1000))
            m = metrics_at_threshold(folds, threshold)
            results.append({"max_hold": max_hold, "n_labeled": int(len(labeled)), "metrics": m})
            print(f"[exp4 {side}] max_hold={max_hold:>2} n={len(labeled):>5} auc={m['auc_combined']:.4f} pf={m['pf']:.2f}")
        return results

    long_res = relabel_and_train("long", 4, LONG_THRESHOLD)
    short_res = relabel_and_train("short", 2, SHORT_THRESHOLD)

    def pick(res: list[dict[str, Any]]) -> dict[str, Any]:
        prod_12 = next(r for r in res if r["max_hold"] == 12)
        best = max(res, key=lambda r: r["metrics"]["auc_combined"])
        gain = best["metrics"]["auc_combined"] - prod_12["metrics"]["auc_combined"]
        return {
            "winner_max_hold": best["max_hold"],
            "auc_gain_vs_12": round(gain, 4),
            "promote": gain >= 0.05 and best["max_hold"] != 12,
        }

    result = {
        "experiment": "exp4_horizon_sweep",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Does relabeling with a different horizon than 12 bars teach a cleaner gate?",
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp4_horizon_sweep.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG best_h={result['decision_long']['winner_max_hold']} ({result['decision_long']['auc_gain_vs_12']:+.3f} AUC); "
        f"SHORT best_h={result['decision_short']['winner_max_hold']} ({result['decision_short']['auc_gain_vs_12']:+.3f})"
    )
    print(f"[exp4] {headline}")
    print(f"[exp4] Saved -> {out}")
    append_log("exp4_horizon_sweep", "Label horizon sweep (6-24 bars)", headline, out)
    return result


# ───────────────── experiment 5: regime-conditional ─────────────────

def exp5_regime_split() -> dict[str, Any]:
    print("[exp5] Loading data...")
    df_1h = load_1h_dataset()
    long_df = prepare_engine_labeled(df_1h, 4, "long")
    short_df = prepare_engine_labeled(df_1h, 2, "short")

    def run(df: pd.DataFrame, name: str, threshold: float, adx_thr: float = 25.0) -> dict[str, Any]:
        X = df[FEATURE_NAMES].to_numpy()
        y = df["label"].to_numpy().astype(int)
        pnl = df["pnl"].to_numpy()
        regime = (df["d_adx"].fillna(0).to_numpy() >= adx_thr).astype(int)  # 1 = trend

        baseline_folds = walk_forward_probs(X, y, pnl, lambda: LogisticRegression(C=0.1, max_iter=1000))
        baseline = metrics_at_threshold(baseline_folds, threshold)

        tscv = TimeSeriesSplit(n_splits=4)
        per_fold: list[dict[str, Any]] = []
        all_probs: list[float] = []
        all_y: list[int] = []
        all_pnl_taken: list[float] = []
        all_y_taken: list[int] = []

        for fi, (tr, te) in enumerate(tscv.split(X)):
            tr_trend = tr[regime[tr] == 1]
            tr_range = tr[regime[tr] == 0]
            if len(tr_trend) < 500 or len(tr_range) < 500:
                per_fold.append({
                    "fold": fi, "skipped": True,
                    "n_trend_train": int(len(tr_trend)),
                    "n_range_train": int(len(tr_range)),
                })
                continue

            sc_t = StandardScaler().fit(X[tr_trend])
            sc_r = StandardScaler().fit(X[tr_range])
            m_t = LogisticRegression(C=0.1, max_iter=1000).fit(sc_t.transform(X[tr_trend]), y[tr_trend])
            m_r = LogisticRegression(C=0.1, max_iter=1000).fit(sc_r.transform(X[tr_range]), y[tr_range])

            X_te = X[te]
            regime_te = regime[te]
            probs_te = np.empty(len(te))
            mask_t = regime_te == 1
            mask_r = ~mask_t
            if mask_t.any():
                probs_te[mask_t] = m_t.predict_proba(sc_t.transform(X_te[mask_t]))[:, 1]
            if mask_r.any():
                probs_te[mask_r] = m_r.predict_proba(sc_r.transform(X_te[mask_r]))[:, 1]

            taken = probs_te >= threshold
            yt = y[te][taken]
            pt = pnl[te][taken]
            n_taken = int(taken.sum())
            wr = float(yt.mean()) if n_taken > 0 else 0.0
            gw = float(pt[pt > 0].sum())
            gl = float(-pt[pt < 0].sum())
            pf = gw / gl if gl > 0 else float("inf")
            try:
                auc = float(roc_auc_score(y[te], probs_te))
            except ValueError:
                auc = float("nan")
            per_fold.append({
                "fold": fi,
                "n_trend_train": int(len(tr_trend)),
                "n_range_train": int(len(tr_range)),
                "n_taken": n_taken,
                "wr": round(wr, 4),
                "pf": round(pf, 3),
                "auc": round(auc, 4),
            })
            all_probs.extend(probs_te.tolist())
            all_y.extend(y[te].tolist())
            all_pnl_taken.extend(pt.tolist())
            all_y_taken.extend(yt.tolist())

        pnl_arr = np.array(all_pnl_taken) if all_pnl_taken else np.array([])
        n_c = int(len(pnl_arr))
        wr_c = float(np.mean(all_y_taken)) if all_y_taken else 0.0
        gw = float(pnl_arr[pnl_arr > 0].sum()) if n_c > 0 else 0.0
        gl = float(-pnl_arr[pnl_arr < 0].sum()) if n_c > 0 else 0.0
        pf_c = gw / gl if gl > 0 else float("inf")
        total = float(pnl_arr.sum()) if n_c > 0 else 0.0
        try:
            auc_c = float(roc_auc_score(all_y, all_probs)) if all_y else float("nan")
        except ValueError:
            auc_c = float("nan")

        combined = {
            "n_taken": n_c,
            "wr": round(wr_c, 4),
            "pf": round(pf_c, 3),
            "total_pnl": round(total, 4),
            "auc_combined": round(auc_c, 4),
        }
        return {
            "adx_threshold": adx_thr,
            "baseline_single": baseline,
            "split": {"per_fold": per_fold, "combined": combined},
        }

    long_res = run(long_df, "long", LONG_THRESHOLD)
    short_res = run(short_df, "short", SHORT_THRESHOLD)

    def pick(res: dict[str, Any]) -> dict[str, Any]:
        pf_single = res["baseline_single"]["pf"]
        pf_split = res["split"]["combined"]["pf"]
        gain = pf_split - pf_single if (pf_single != float("inf") and pf_split != float("inf")) else 0.0
        return {
            "pf_single": pf_single,
            "pf_split": pf_split,
            "pf_gain_vs_single": round(gain, 3),
            "promote": gain >= 0.3,
            "production_cost": "would require a regime-router in long/short-engine.ts that reads d_adx at inference time",
        }

    result = {
        "experiment": "exp5_regime_split",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Does splitting training by d_adx regime (trend >= 25 vs range < 25) produce better OOS metrics than a single model?",
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp5_regime_split.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG pf_gain={result['decision_long']['pf_gain_vs_single']:+.2f}; "
        f"SHORT pf_gain={result['decision_short']['pf_gain_vs_single']:+.2f}"
    )
    print(f"[exp5] {headline}")
    print(f"[exp5] Saved -> {out}")
    append_log("exp5_regime_split", "Regime-conditional models (ADX split)", headline, out)
    return result


# ───────────────── experiment 6: train-short / eval-at-production ─────────────────

def exp6_train_short_eval_at_prod() -> dict[str, Any]:
    """Validator for exp4: train the gate with labels at short horizons but evaluate
    OOS PnL using the production max_hold=12. Tests whether the AUC gain from short
    training labels translates to real money when the bot actually holds longer.
    """
    print("[exp6] Loading data...")
    df_1h = load_1h_dataset()
    PROD_HOLD = 12  # backend engine always exits by bar 12

    def run(side: str, hours: int, threshold: float, train_horizons: list[int]) -> dict[str, Any]:
        df_engine = build_candles(df_1h, hours)
        df_daily = build_candles(df_1h, 24)
        df_daily_feat = compute_daily_features(df_daily)
        ind = compute_engine_indicators(df_engine)
        feat = build_feature_matrix(df_engine, ind, df_daily_feat)
        c, h, l = ind["close"], ind["high"], ind["low"]
        atr14 = ind["atr14"]
        d_rsi_arr = feat["d_rsi"].to_numpy()

        # Precompute per-bar pnl at BOTH training horizons AND at the prod horizon.
        # pnl_prod[i] is the realistic PnL if we deploy and hold up to PROD_HOLD bars.
        def compute_pnls(max_hold: int) -> np.ndarray:
            arr = np.full(len(feat), np.nan)
            for i in range(len(feat)):
                if np.isnan(d_rsi_arr[i]):
                    continue
                if side == "long":
                    if d_rsi_arr[i] <= DAILY_RSI_LONG:
                        continue
                    arr[i] = simulate_long(i, c, h, l, atr14, max_hold)
                else:
                    if d_rsi_arr[i] >= DAILY_RSI_SHORT:
                        continue
                    arr[i] = simulate_short(i, c, h, l, max_hold)
            return arr

        pnl_prod = compute_pnls(PROD_HOLD)

        results = []
        for h_train in train_horizons:
            pnl_train = pnl_prod if h_train == PROD_HOLD else compute_pnls(h_train)
            # Build label from h_train pnl, keep pnl_prod for evaluation
            labels = np.where(np.isnan(pnl_train), np.nan, (pnl_train > 0).astype(float))
            f2 = feat.copy()
            f2["label"] = labels
            f2["pnl_train"] = pnl_train
            f2["pnl_prod"] = pnl_prod
            labeled = f2.dropna(subset=["label"]).copy()
            labeled[FEATURE_NAMES] = labeled[FEATURE_NAMES].fillna(0.0)

            X = labeled[FEATURE_NAMES].to_numpy()
            y = labeled["label"].to_numpy().astype(int)
            pt_train = labeled["pnl_train"].to_numpy()
            pt_prod = labeled["pnl_prod"].to_numpy()

            tscv = TimeSeriesSplit(n_splits=4)
            per_fold = []
            combined = {"train": [], "prod": [], "y": [], "probs": []}
            for fi, (tr, te) in enumerate(tscv.split(X)):
                sc = StandardScaler().fit(X[tr])
                m = LogisticRegression(C=0.1, max_iter=1000).fit(sc.transform(X[tr]), y[tr])
                probs = m.predict_proba(sc.transform(X[te]))[:, 1]
                taken = probs >= threshold
                n_taken = int(taken.sum())

                # PnL evaluated at the TRAINING horizon (what exp4 measured)
                tr_pnl_taken = pt_train[te][taken]
                wr_train = float((tr_pnl_taken > 0).mean()) if n_taken > 0 else 0.0
                gw_tr = float(tr_pnl_taken[tr_pnl_taken > 0].sum())
                gl_tr = float(-tr_pnl_taken[tr_pnl_taken < 0].sum())
                pf_train = gw_tr / gl_tr if gl_tr > 0 else float("inf")

                # PnL evaluated at PRODUCTION horizon (realistic)
                pr_pnl_taken = pt_prod[te][taken]
                wr_prod = float((pr_pnl_taken > 0).mean()) if n_taken > 0 else 0.0
                gw_pr = float(pr_pnl_taken[pr_pnl_taken > 0].sum())
                gl_pr = float(-pr_pnl_taken[pr_pnl_taken < 0].sum())
                pf_prod = gw_pr / gl_pr if gl_pr > 0 else float("inf")

                try:
                    auc = float(roc_auc_score(y[te], probs))
                except ValueError:
                    auc = float("nan")

                per_fold.append({
                    "fold": fi,
                    "n_taken": n_taken,
                    "auc": round(auc, 4),
                    "train_eval": {"wr": round(wr_train, 4), "pf": round(pf_train, 3), "total_pnl": round(float(tr_pnl_taken.sum()), 4)},
                    "prod_eval": {"wr": round(wr_prod, 4), "pf": round(pf_prod, 3), "total_pnl": round(float(pr_pnl_taken.sum()), 4)},
                })
                combined["train"].extend(tr_pnl_taken.tolist())
                combined["prod"].extend(pr_pnl_taken.tolist())
                combined["y"].extend(y[te].tolist())
                combined["probs"].extend(probs.tolist())

            def summarize(pnl_list: list[float]) -> dict[str, float]:
                arr = np.array(pnl_list) if pnl_list else np.array([])
                if len(arr) == 0:
                    return {"n": 0, "wr": 0.0, "pf": 0.0, "total_pnl": 0.0}
                gw = float(arr[arr > 0].sum())
                gl = float(-arr[arr < 0].sum())
                return {
                    "n": int(len(arr)),
                    "wr": round(float((arr > 0).mean()), 4),
                    "pf": round(gw / gl if gl > 0 else float("inf"), 3),
                    "total_pnl": round(float(arr.sum()), 4),
                }

            results.append({
                "h_train": h_train,
                "n_labeled": int(len(labeled)),
                "baseline_label_positive_rate": round(float(y.mean()), 4),
                "per_fold": per_fold,
                "combined_at_train_horizon": summarize(combined["train"]),
                "combined_at_prod_horizon": summarize(combined["prod"]),
                "combined_auc": round(float(roc_auc_score(combined["y"], combined["probs"])), 4),
            })
            print(
                f"[exp6 {side}] h_train={h_train:>2}  "
                f"auc={results[-1]['combined_auc']:.4f}  "
                f"prod_wr={results[-1]['combined_at_prod_horizon']['wr']:.3f}  "
                f"prod_pf={results[-1]['combined_at_prod_horizon']['pf']:.2f}  "
                f"prod_pnl={results[-1]['combined_at_prod_horizon']['total_pnl']:.2f}"
            )
        return results

    long_res = run("long", 4, LONG_THRESHOLD, train_horizons=[6, 8, 10, 12])
    short_res = run("short", 2, SHORT_THRESHOLD, train_horizons=[6, 8, 10, 12])

    def pick(res: list[dict[str, Any]]) -> dict[str, Any]:
        prod12 = next(r for r in res if r["h_train"] == 12)
        best = max(res, key=lambda r: r["combined_at_prod_horizon"]["total_pnl"])
        gain_pnl = best["combined_at_prod_horizon"]["total_pnl"] - prod12["combined_at_prod_horizon"]["total_pnl"]
        gain_pf = best["combined_at_prod_horizon"]["pf"] - prod12["combined_at_prod_horizon"]["pf"]
        if abs(prod12["combined_at_prod_horizon"]["total_pnl"]) < 1e-6:
            gain_pct = 0.0
        else:
            gain_pct = gain_pnl / abs(prod12["combined_at_prod_horizon"]["total_pnl"]) * 100
        return {
            "winner_h_train": best["h_train"],
            "baseline_h_train": 12,
            "prod_pnl_gain_pct": round(gain_pct, 2),
            "prod_pf_gain": round(gain_pf, 3),
            "promote": gain_pct >= 5.0 and best["h_train"] != 12,
        }

    result = {
        "experiment": "exp6_train_short_eval_at_prod",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "If we train the gate on short-horizon labels (6/8/10 bars) but the engine holds to PROD=12, does OOS realistic PnL improve over training on 12-bar labels?",
        "production_max_hold": PROD_HOLD,
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp6_train_short_eval_at_prod.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG best_h_train={result['decision_long']['winner_h_train']} "
        f"({result['decision_long']['prod_pnl_gain_pct']:+.1f}% PnL vs h_train=12); "
        f"SHORT best_h_train={result['decision_short']['winner_h_train']} "
        f"({result['decision_short']['prod_pnl_gain_pct']:+.1f}%)"
    )
    print(f"[exp6] {headline}")
    print(f"[exp6] Saved -> {out}")
    append_log("exp6_train_short_eval_at_prod", "Train-on-short / eval-at-prod (validator for exp4)", headline, out)
    return result


# ───────────────── experiment 7: combined top-10 + short h_train, eval at prod ─────────────────

# Top-10 lists discovered in exp3 (ranked by |coef| on scaled features of the full-data LR fit)
TOP10_LONG = [
    "dist_e100", "d_trend", "dist_e21", "d_bbw", "rsi14",
    "e21s", "d_rsi", "d_adx", "mhist_norm", "bbw",
]
TOP10_SHORT = [
    "dist_e100", "d_trend", "dist_e50", "d_rsi", "d_bbw",
    "d_adx", "d_atr_p", "atr_p", "rsi7", "bb_pos",
]


def exp7_combined_top10_and_short_horizon() -> dict[str, Any]:
    """Final decision-ready experiment: combine top-10 features + short training horizon
    (LONG h_train=6, SHORT h_train=8) and evaluate with the production max_hold=12 exit rule.

    Compares 4 variants per engine:
        A. baseline           (all 29 features, h_train = 12)         ← current production
        B. top10_only         (top 10 features,  h_train = 12)
        C. short_h_only       (all 29 features,  h_train = 6 or 8)
        D. combined           (top 10 features,  h_train = 6 or 8)

    The total_pnl in prod-horizon is the decision metric.
    """
    print("[exp7] Loading data...")
    df_1h = load_1h_dataset()
    PROD_HOLD = 12

    def run(side: str, hours: int, threshold: float, short_h: int, top10: list[str]) -> dict[str, Any]:
        df_engine = build_candles(df_1h, hours)
        df_daily = build_candles(df_1h, 24)
        df_daily_feat = compute_daily_features(df_daily)
        ind = compute_engine_indicators(df_engine)
        feat = build_feature_matrix(df_engine, ind, df_daily_feat)
        c, h, l = ind["close"], ind["high"], ind["low"]
        atr14 = ind["atr14"]
        d_rsi_arr = feat["d_rsi"].to_numpy()

        def compute_pnls(max_hold: int) -> np.ndarray:
            arr = np.full(len(feat), np.nan)
            for i in range(len(feat)):
                if np.isnan(d_rsi_arr[i]):
                    continue
                if side == "long":
                    if d_rsi_arr[i] <= DAILY_RSI_LONG:
                        continue
                    arr[i] = simulate_long(i, c, h, l, atr14, max_hold)
                else:
                    if d_rsi_arr[i] >= DAILY_RSI_SHORT:
                        continue
                    arr[i] = simulate_short(i, c, h, l, max_hold)
            return arr

        pnl_prod = compute_pnls(PROD_HOLD)
        pnl_short = compute_pnls(short_h)

        top10_idx = [FEATURE_NAMES.index(n) for n in top10]
        full_idx = list(range(len(FEATURE_NAMES)))

        variants = []
        for vname, feat_idx, use_short_label in [
            ("A_baseline",      full_idx,  False),
            ("B_top10_only",    top10_idx, False),
            ("C_short_h_only",  full_idx,  True),
            ("D_combined",      top10_idx, True),
        ]:
            pnl_label = pnl_short if use_short_label else pnl_prod
            labels = np.where(np.isnan(pnl_label), np.nan, (pnl_label > 0).astype(float))
            f2 = feat.copy()
            f2["label"] = labels
            f2["pnl_prod"] = pnl_prod
            labeled = f2.dropna(subset=["label"]).copy()
            labeled[FEATURE_NAMES] = labeled[FEATURE_NAMES].fillna(0.0)

            X = labeled[FEATURE_NAMES].to_numpy()[:, feat_idx]
            y = labeled["label"].to_numpy().astype(int)
            pnl_eval = labeled["pnl_prod"].to_numpy()

            tscv = TimeSeriesSplit(n_splits=4)
            prod_pnls: list[float] = []
            all_y: list[int] = []
            all_probs: list[float] = []
            per_fold = []
            for fi, (tr, te) in enumerate(tscv.split(X)):
                sc = StandardScaler().fit(X[tr])
                m = LogisticRegression(C=0.1, max_iter=1000).fit(sc.transform(X[tr]), y[tr])
                probs = m.predict_proba(sc.transform(X[te]))[:, 1]
                taken = probs >= threshold
                pt = pnl_eval[te][taken]
                n_taken = int(taken.sum())
                wr = float((pt > 0).mean()) if n_taken > 0 else 0.0
                gw = float(pt[pt > 0].sum())
                gl = float(-pt[pt < 0].sum())
                pf = gw / gl if gl > 0 else float("inf")
                try:
                    auc = float(roc_auc_score(y[te], probs))
                except ValueError:
                    auc = float("nan")
                per_fold.append({
                    "fold": fi, "n_taken": n_taken, "auc": round(auc, 4),
                    "wr": round(wr, 4), "pf": round(pf, 3),
                    "total_pnl": round(float(pt.sum()), 4),
                })
                prod_pnls.extend(pt.tolist())
                all_y.extend(y[te].tolist())
                all_probs.extend(probs.tolist())

            arr = np.array(prod_pnls) if prod_pnls else np.array([])
            n_c = int(len(arr))
            gw = float(arr[arr > 0].sum()) if n_c > 0 else 0.0
            gl = float(-arr[arr < 0].sum()) if n_c > 0 else 0.0
            combined = {
                "n_taken": n_c,
                "wr": round(float((arr > 0).mean()) if n_c > 0 else 0.0, 4),
                "pf": round(gw / gl if gl > 0 else float("inf"), 3),
                "total_pnl": round(float(arr.sum()) if n_c > 0 else 0.0, 4),
                "auc": round(float(roc_auc_score(all_y, all_probs)), 4) if all_y else float("nan"),
            }
            variants.append({
                "variant": vname,
                "n_features": len(feat_idx),
                "h_train": short_h if use_short_label else PROD_HOLD,
                "per_fold": per_fold,
                "combined_at_prod_horizon": combined,
            })
            print(
                f"[exp7 {side}] {vname:15s} k={len(feat_idx):>2} h_train={(short_h if use_short_label else PROD_HOLD):>2}  "
                f"auc={combined['auc']:.4f}  wr={combined['wr']:.3f}  "
                f"pf={combined['pf']:.2f}  pnl={combined['total_pnl']:.2f}"
            )
        return {"variants": variants, "top10": top10, "short_h": short_h}

    long_res = run("long", 4, LONG_THRESHOLD, short_h=6, top10=TOP10_LONG)
    short_res = run("short", 2, SHORT_THRESHOLD, short_h=8, top10=TOP10_SHORT)

    def pick(res: dict[str, Any]) -> dict[str, Any]:
        variants = res["variants"]
        baseline = next(v for v in variants if v["variant"] == "A_baseline")
        combined = next(v for v in variants if v["variant"] == "D_combined")
        top10 = next(v for v in variants if v["variant"] == "B_top10_only")
        short_h = next(v for v in variants if v["variant"] == "C_short_h_only")
        best = max(variants, key=lambda v: v["combined_at_prod_horizon"]["total_pnl"])
        base_pnl = baseline["combined_at_prod_horizon"]["total_pnl"]
        def gain(v: dict[str, Any]) -> float:
            if abs(base_pnl) < 1e-6:
                return 0.0
            return (v["combined_at_prod_horizon"]["total_pnl"] - base_pnl) / abs(base_pnl) * 100
        return {
            "best_variant": best["variant"],
            "gains_vs_baseline_pct": {
                "B_top10_only": round(gain(top10), 2),
                "C_short_h_only": round(gain(short_h), 2),
                "D_combined": round(gain(combined), 2),
            },
            "additive": round(
                gain(combined) - gain(top10) - gain(short_h), 2
            ),
            "promote": gain(best) >= 5.0 and best["variant"] != "A_baseline",
        }

    result = {
        "experiment": "exp7_combined_top10_and_short_horizon",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Do the gains from exp3 (top10 features) and exp6 (short h_train) stack, and does the combination cross the 5% promotion threshold on prod-horizon PnL?",
        "production_max_hold": PROD_HOLD,
        "long": long_res,
        "short": short_res,
        "decision_long": pick(long_res),
        "decision_short": pick(short_res),
    }
    out = REPORTS_DIR / "exp7_combined_top10_and_short_horizon.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG best={result['decision_long']['best_variant']} "
        f"(D_combined {result['decision_long']['gains_vs_baseline_pct']['D_combined']:+.1f}%); "
        f"SHORT best={result['decision_short']['best_variant']} "
        f"(D_combined {result['decision_short']['gains_vs_baseline_pct']['D_combined']:+.1f}%)"
    )
    print(f"[exp7] {headline}")
    print(f"[exp7] Saved -> {out}")
    append_log("exp7_combined_top10_and_short_horizon", "Combined top10 + short h_train (validator)", headline, out)
    return result


# ───────────────── experiment 8: temporal sample weighting on futures data ─────────────────

# Uses v2.1.0 config (LONG_MAX_HOLD=6, SHORT_MAX_HOLD=8, TOP10_SHORT subset for SHORT).
# Data source: Binance Futures Perpetual (btc_1h_binance_real.csv), NOT spot.
# Sweep half-life in bars per engine. LONG is 4H → 2190 bars/year.
# SHORT is 2H → 4380 bars/year.

_BARS_PER_YEAR_LONG = 365 * 24 // 4     # 2190
_BARS_PER_YEAR_SHORT = 365 * 24 // 2    # 4380

_HALF_LIFE_VARIANTS_LONG: list[tuple[str, int | None]] = [
    ("none", None),
    ("hl_6mo", _BARS_PER_YEAR_LONG // 2),
    ("hl_1yr", _BARS_PER_YEAR_LONG),
    ("hl_2yr", _BARS_PER_YEAR_LONG * 2),
    ("hl_3yr", _BARS_PER_YEAR_LONG * 3),
]
_HALF_LIFE_VARIANTS_SHORT: list[tuple[str, int | None]] = [
    ("none", None),
    ("hl_6mo", _BARS_PER_YEAR_SHORT // 2),
    ("hl_1yr", _BARS_PER_YEAR_SHORT),
    ("hl_2yr", _BARS_PER_YEAR_SHORT * 2),
    ("hl_3yr", _BARS_PER_YEAR_SHORT * 3),
]


def _load_futures_csv() -> pd.DataFrame:
    path = DATA_DIR / "btc_1h_binance_real.csv"
    if not path.exists():
        raise FileNotFoundError(
            f"Missing {path}. Run `python download_data.py` first to fetch real "
            f"Binance Futures klines."
        )
    df = pd.read_csv(path)
    dt = pd.to_datetime(df["datetime"], utc=True).dt.tz_convert(None)
    df["timestamp"] = (dt.values.astype("datetime64[ns]").view("int64") // 1_000_000).astype("int64")
    df = df[["timestamp", "open", "high", "low", "close", "volume"]].copy()
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    return df.drop_duplicates("timestamp").sort_values("timestamp").reset_index(drop=True)


def _exp8_halflife_bars(n: int, half_life: int | None) -> np.ndarray | None:
    """Return sample weights length n under exponential half-life decay, or None
    for uniform weighting. Newest bar (index n-1) gets weight 1.0; bars
    half_life older get 0.5."""
    if half_life is None:
        return None
    idx = np.arange(n, dtype=np.float64)
    return np.power(2.0, (idx - (n - 1)) / float(half_life))


def _exp8_run(df: pd.DataFrame, threshold: float, feature_subset: list[str] | None,
              variants: list[tuple[str, int | None]]) -> list[dict[str, Any]]:
    cols = feature_subset if feature_subset is not None else FEATURE_NAMES
    X = df[cols].to_numpy()
    y = df["label"].to_numpy().astype(int)
    pnl = df["pnl"].to_numpy()

    out = []
    for vname, hl in variants:
        per_fold: list[dict[str, Any]] = []
        all_pnl: list[float] = []
        all_y_taken: list[int] = []
        all_y: list[int] = []
        all_probs: list[float] = []

        tscv = TimeSeriesSplit(n_splits=4)
        for fi, (tr, te) in enumerate(tscv.split(X)):
            sc = StandardScaler().fit(X[tr])
            w = _exp8_halflife_bars(len(tr), hl)
            m = LogisticRegression(C=0.1, max_iter=1000)
            m.fit(sc.transform(X[tr]), y[tr], sample_weight=w)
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
            per_fold.append({
                "fold": fi, "n_train": int(len(tr)), "n_test": int(len(te)),
                "n_taken": n_taken, "wr": round(wr, 4),
                "pf": round(pf, 3), "auc": round(auc, 4),
                "total_pnl": round(float(pt.sum()), 4),
            })
            all_pnl.extend(pt.tolist())
            all_y_taken.extend(y[te][taken].tolist())
            all_y.extend(y[te].tolist())
            all_probs.extend(probs.tolist())

        arr = np.array(all_pnl) if all_pnl else np.array([])
        n_c = int(len(arr))
        wr_c = float(np.mean(all_y_taken)) if all_y_taken else 0.0
        gw = float(arr[arr > 0].sum()) if n_c > 0 else 0.0
        gl = float(-arr[arr < 0].sum()) if n_c > 0 else 0.0
        pf_c = gw / gl if gl > 0 else float("inf")
        try:
            auc_c = float(roc_auc_score(all_y, all_probs)) if all_y else float("nan")
        except ValueError:
            auc_c = float("nan")
        combined = {
            "n_taken": n_c,
            "wr": round(wr_c, 4),
            "pf": round(pf_c, 3),
            "total_pnl": round(float(arr.sum()) if n_c > 0 else 0.0, 4),
            "auc": round(auc_c, 4),
        }
        auc23 = round((per_fold[2]["auc"] + per_fold[3]["auc"]) / 2, 4)
        out.append({
            "name": vname,
            "half_life_bars": hl,
            "per_fold": per_fold,
            "combined_oos": combined,
            "avg_auc_folds_23": auc23,
        })
        print(
            f"[exp8]   {vname:<8} hl={str(hl):>6}  "
            f"auc_all={combined['auc']:.4f}  "
            f"avg_auc_23={auc23:.4f}  "
            f"pf={combined['pf']:.2f}  "
            f"pnl={combined['total_pnl']:.2f}  "
            f"n_taken={combined['n_taken']}"
        )
    return out


def _exp8_pick(variants: list[dict[str, Any]]) -> dict[str, Any]:
    baseline = next(v for v in variants if v["name"] == "none")
    best = max((v for v in variants if v["name"] != "none"),
               key=lambda v: v["avg_auc_folds_23"])
    auc_gain = best["avg_auc_folds_23"] - baseline["avg_auc_folds_23"]
    pnl_gain = best["combined_oos"]["total_pnl"] - baseline["combined_oos"]["total_pnl"]
    # Soft guard: note if fold0/fold1 AUC regressed by > 0.02
    fold0_reg = baseline["per_fold"][0]["auc"] - best["per_fold"][0]["auc"]
    fold1_reg = baseline["per_fold"][1]["auc"] - best["per_fold"][1]["auc"]
    soft_warn = []
    if fold0_reg > 0.02:
        soft_warn.append(f"fold0 regressed {fold0_reg:+.3f} AUC")
    if fold1_reg > 0.02:
        soft_warn.append(f"fold1 regressed {fold1_reg:+.3f} AUC")
    return {
        "winner": best["name"],
        "winner_half_life_bars": best["half_life_bars"],
        "winner_avg_auc_folds_23": best["avg_auc_folds_23"],
        "baseline_avg_auc_folds_23": baseline["avg_auc_folds_23"],
        "auc_gain_vs_baseline": round(auc_gain, 4),
        "winner_total_pnl": best["combined_oos"]["total_pnl"],
        "baseline_total_pnl": baseline["combined_oos"]["total_pnl"],
        "pnl_gain_vs_baseline": round(pnl_gain, 4),
        "promote": bool(auc_gain >= 0.01 and pnl_gain >= 0),
        "soft_warnings": soft_warn,
    }


def exp8_temporal_weighting() -> dict[str, Any]:
    """Sweep sample-weight half-lives on Binance Futures data. Current v2.1.0
    config for labels (LONG h_train=6, SHORT h_train=8, SHORT top-10 subset).
    Ranking metric: average AUC of folds 2 and 3 (most recent 40% of data).
    """
    print("[exp8] Loading Binance Futures real data...")
    df_1h = _load_futures_csv()
    print(f"[exp8] {len(df_1h)} 1H rows, "
          f"{pd.Timestamp(df_1h['timestamp'].iloc[0], unit='ms')} -> "
          f"{pd.Timestamp(df_1h['timestamp'].iloc[-1], unit='ms')}")

    def _prepare(engine_hours: int, side: str) -> pd.DataFrame:
        df_engine = build_candles(df_1h, engine_hours)
        df_daily = build_candles(df_1h, 24)
        df_daily_feat = compute_daily_features(df_daily)
        ind = compute_engine_indicators(df_engine)
        feat = build_feature_matrix(df_engine, ind, df_daily_feat)
        return label_signals(feat, ind, side)

    long_df = _prepare(4, "long")
    short_df = _prepare(2, "short")
    print(f"[exp8] LONG labeled={len(long_df)}  SHORT labeled={len(short_df)}")

    print(f"\n[exp8] --- LONG sweep (half-life variants, 29 features, threshold={LONG_THRESHOLD}) ---")
    long_variants = _exp8_run(long_df, LONG_THRESHOLD, None, _HALF_LIFE_VARIANTS_LONG)

    print(f"\n[exp8] --- SHORT sweep (half-life variants, top-10 features, threshold={SHORT_THRESHOLD}) ---")
    short_variants = _exp8_run(short_df, SHORT_THRESHOLD, TOP10_SHORT, _HALF_LIFE_VARIANTS_SHORT)

    long_decision = _exp8_pick(long_variants)
    short_decision = _exp8_pick(short_variants)

    result = {
        "experiment": "exp8_temporal_weighting",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "hypothesis": "Does exponential-decay sample weighting by bar-age lift predictive power on the most recent data (folds 2+3)?",
        "data_source": "btc_1h_binance_real.csv",
        "ranking_metric": "avg_auc_folds_23",
        "promotion_rules": {
            "auc_gain_min": 0.01,
            "pnl_gain_min": 0.0,
        },
        "long": {
            "variants": long_variants,
            **long_decision,
        },
        "short": {
            "variants": short_variants,
            **short_decision,
        },
    }
    out = REPORTS_DIR / "exp8_temporal_weighting.json"
    out.write_text(json.dumps(result, indent=2))
    headline = (
        f"LONG winner={long_decision['winner']} "
        f"(auc_gain={long_decision['auc_gain_vs_baseline']:+.4f}, pnl_gain={long_decision['pnl_gain_vs_baseline']:+.2f}, "
        f"promote={long_decision['promote']}); "
        f"SHORT winner={short_decision['winner']} "
        f"(auc_gain={short_decision['auc_gain_vs_baseline']:+.4f}, pnl_gain={short_decision['pnl_gain_vs_baseline']:+.2f}, "
        f"promote={short_decision['promote']})"
    )
    print(f"\n[exp8] {headline}")
    print(f"[exp8] Saved -> {out}")
    append_log("exp8_temporal_weighting", "Temporal sample weighting on futures data", headline, out)
    return result


# ───────────────── log appender ─────────────────

def append_log(exp_id: str, question: str, headline: str, report_path: Path) -> None:
    date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    rel = report_path.relative_to(ROOT).as_posix()
    row = f"| {date} | {exp_id} | {question} | {headline} | [{rel}]({rel}) |"
    content = README_PATH.read_text(encoding="utf-8")
    placeholder = "| — | (first run pending) | — | — | — |"
    if placeholder in content:
        content = content.replace(placeholder, row)
    else:
        content = content.rstrip() + "\n" + row + "\n"
    README_PATH.write_text(content, encoding="utf-8")


# ───────────────── main ─────────────────

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exp", choices=["1", "2", "3", "4", "5", "6", "7", "8", "all"], required=True)
    args = parser.parse_args()

    runners = {
        "1": exp1_threshold_sweep,
        "2": exp2_model_comparison,
        "3": exp3_feature_pruning,
        "4": exp4_horizon_sweep,
        "5": exp5_regime_split,
        "6": exp6_train_short_eval_at_prod,
        "7": exp7_combined_top10_and_short_horizon,
        "8": exp8_temporal_weighting,
    }
    if args.exp == "all":
        for k in ["1", "2", "3", "4", "5", "6", "7", "8"]:
            runners[k]()
    else:
        runners[args.exp]()
    return 0


if __name__ == "__main__":
    sys.exit(main())

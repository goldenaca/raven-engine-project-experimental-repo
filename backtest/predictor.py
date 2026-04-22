"""
Standalone ML predictor for backtesting.
Loads model.json and implements LR sigmoid prediction + NaN handling.

Supports two model types:
- LR (default, when "type" is missing or "lr"): pure-Python sigmoid over
  scaled features × coefficients.
- XGB ("type"="xgb"): loads an XGBoost booster from the path in
  model["engines"][engine]["booster_path"] on first use, then uses
  booster.predict for scoring. Requires `xgboost` installed.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

MODEL_PATH = Path(__file__).resolve().parent.parent / "backend" / "src" / "ml" / "model.json"

ML_MAX_NAN_FEATURES = 3
ML_MAX_RISK_MULT = 1.5

# Lazy cache for XGB boosters: {(engine, booster_path): booster}
_XGB_CACHE: dict[str, Any] = {}


def load_model(path: Path = MODEL_PATH) -> dict[str, Any]:
    with open(path) as f:
        return json.load(f)


def _load_xgb_booster(booster_path: str) -> Any:
    """Load and cache an XGBoost booster from disk."""
    if booster_path in _XGB_CACHE:
        return _XGB_CACHE[booster_path]
    import xgboost as xgb  # lazy import
    booster = xgb.Booster()
    booster.load_model(booster_path)
    _XGB_CACHE[booster_path] = booster
    return booster


def _predict_proba_xgb(features: dict[str, float], cfg: dict[str, Any]) -> tuple[float, int, list[str]]:
    import numpy as np
    import xgboost as xgb
    feature_names = cfg["feature_names"]
    means = cfg["scaler_mean"]
    scales = cfg["scaler_scale"]
    nan_count = 0
    nan_features: list[str] = []
    vec = np.zeros(len(feature_names), dtype=np.float64)
    for i, name in enumerate(feature_names):
        raw = features.get(name, float("nan"))
        if math.isnan(raw) or scales[i] == 0:
            nan_count += 1
            nan_features.append(name)
            vec[i] = 0.0
        else:
            s = (raw - means[i]) / scales[i]
            if math.isnan(s):
                nan_count += 1
                nan_features.append(name)
                vec[i] = 0.0
            else:
                vec[i] = s
    booster = _load_xgb_booster(cfg["booster_path"])
    dm = xgb.DMatrix(vec.reshape(1, -1), feature_names=list(feature_names))
    prob = float(booster.predict(dm)[0])
    return prob, nan_count, nan_features


def predict_proba(
    features: dict[str, float],
    cfg: dict[str, Any],
) -> tuple[float, int, list[str]]:
    """Predict probability. Dispatches to XGB if cfg["type"]=="xgb"."""
    if cfg.get("type") == "xgb":
        return _predict_proba_xgb(features, cfg)
    feature_names = cfg["feature_names"]
    means = cfg["scaler_mean"]
    scales = cfg["scaler_scale"]
    coefs = cfg["coefficients"]
    intercept = cfg["intercept"]

    z = intercept
    nan_count = 0
    nan_features: list[str] = []

    for i, name in enumerate(feature_names):
        raw = features.get(name, float("nan"))
        if math.isnan(raw) or scales[i] == 0:
            nan_count += 1
            nan_features.append(name)
            scaled = 0.0
        else:
            scaled = (raw - means[i]) / scales[i]
            if math.isnan(scaled):
                nan_count += 1
                nan_features.append(name)
                scaled = 0.0
        z += coefs[i] * scaled

    probability = 1.0 / (1.0 + math.exp(-z))
    return probability, nan_count, nan_features


def should_take_trade(
    features: dict[str, float],
    cfg: dict[str, Any],
    ml_max_risk_mult: float = ML_MAX_RISK_MULT,
) -> dict[str, Any]:
    """Full trade decision. Returns dict with take, probability, risk_multiplier, nan_count.

    `ml_max_risk_mult` overrides the default cap (1.5×) — used by experiments.
    """
    prob, nan_count, nan_features = predict_proba(features, cfg)
    threshold = cfg["threshold"]

    if nan_count >= ML_MAX_NAN_FEATURES:
        return {
            "take": False,
            "probability": float("nan"),
            "risk_multiplier": 0.0,
            "nan_count": nan_count,
            "nan_features": nan_features,
            "reason": "too_many_nan",
        }

    take = prob >= threshold
    risk_mult = min(prob / threshold, ml_max_risk_mult) if take else 0.0

    return {
        "take": take,
        "probability": prob,
        "risk_multiplier": risk_mult,
        "nan_count": nan_count,
        "nan_features": nan_features,
        "reason": None if take else "below_threshold",
    }

"""
Event-driven engine simulator for backtesting.
Replicates the full production bot logic: vol-scale sizing, cooldowns,
consumed flags, ML reject->accept transitions, SL/TP/timeout exits.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd

from predictor import should_take_trade

# ── Constants (matching backend/src/constants.ts) ──

LONG_CANDLE_HOURS = 4
SHORT_CANDLE_HOURS = 2
LONG_SL_ATR_MULT = 2.0
LONG_TP_ATR_MULT = 8.0
SHORT_SL_PCT = 0.03
SHORT_TP_PCT = 0.06
LONG_MAX_HOLD_HOURS = 48
SHORT_MAX_HOLD_HOURS = 24
DAILY_RSI_THRESHOLD = 50

ML_THRESHOLD_LONG = 0.55
ML_THRESHOLD_SHORT = 0.50

VOL_SCALE_TIERS = [
    (0.8, 0.03),
    (1.0, 0.025),
    (1.2, 0.02),
    (1.5, 0.015),
    (float("inf"), 0.01),
]
COOLDOWN_POST_LOSS_HOURS = 2
MAX_CONSECUTIVE_LOSSES = 5
PAUSE_HOURS = 12

MS_PER_HOUR = 3_600_000


# ── Config (tunable per-experiment) ──

@dataclass
class BacktestConfig:
    """All tunable parameters for a backtest run. Defaults match PRODUCTION v6.1
    (2.1.0 model + cap 2.0 + max_hold aligned to training horizon 6/8 candles).
    """
    # Capital / fees
    capital: float = 10_000.0
    fee_rt: float = 0.0012
    slippage_bps: float = 0.0
    compound: bool = True

    # ML thresholds (override model.json — leave None to use model.json defaults 0.55/0.50)
    long_threshold_override: float | None = None
    short_threshold_override: float | None = None
    ml_max_risk_mult: float = 2.0  # v6.1: raised from 1.5 after Exp B

    # LONG SL/TP (ATR-based)
    long_sl_atr_mult: float = 2.0
    long_tp_atr_mult: float = 8.0

    # SHORT SL/TP — either fixed % or ATR-based
    short_use_atr: bool = False
    short_sl_pct: float = 0.03
    short_tp_pct: float = 0.06
    short_sl_atr_mult: float = 2.0
    short_tp_atr_mult: float = 4.0

    # Max hold per engine — v6.1: reduced from 12/12 to 6/8 to match ML training horizon
    long_max_hold_hours: int = 24   # 6 candles × 4H  (was 48H)
    short_max_hold_hours: int = 16  # 8 candles × 2H  (was 24H)

    # Vol-scale sizing: "tiered" (5 buckets) or "continuous" (1/sqrt formula)
    vol_scale_mode: str = "tiered"
    vol_scale_min_risk: float = 0.01
    vol_scale_max_risk: float = 0.03
    vol_scale_base_risk: float = 0.02  # used for continuous mode

    # Validation knobs: disable to emulate ml/train_model.py label_signals behavior
    disable_cooldowns: bool = False
    disable_consumed: bool = False
    disable_loss_pause: bool = False

    # Experiment toggles
    disable_daily_rsi_filter: bool = False  # Exp D: let ML decide, no RSI gate
    sizing_mode: str = "linear"             # "linear" (baseline) or "afml" (CDF-based)


# ── State ──

@dataclass
class EngineState:
    consumed: bool = False
    ml_last_accepted: bool = False
    cooldown_until: int = 0
    consecutive_losses: int = 0
    open_trade: dict[str, Any] | None = None


@dataclass
class SimState:
    long: EngineState = field(default_factory=EngineState)
    short: EngineState = field(default_factory=EngineState)
    capital: float = 10_000.0
    initial_capital: float = 10_000.0
    paused_until: int = 0
    trades: list[dict[str, Any]] = field(default_factory=list)
    trade_counter: int = 0


# ── Helpers ──

def vol_scale_risk(vol_ratio_atr: float, cfg: "BacktestConfig | None" = None) -> tuple[float, float]:
    """Return (risk_pct, vol_ratio) based on vol-scale.
    vol_ratio_atr = atr_p / sma30(atr_p), already computed in indicators.

    Mode "tiered": 5-bucket lookup (production default).
    Mode "continuous": risk = base / sqrt(vol_ratio), clamped to [min, max].
    """
    if cfg is None:
        cfg = BacktestConfig()

    if math.isnan(vol_ratio_atr):
        return cfg.vol_scale_base_risk, 1.0

    if cfg.vol_scale_mode == "continuous":
        # Risk inversely proportional to sqrt of volatility ratio
        vr = max(vol_ratio_atr, 0.1)  # floor to avoid explosion
        risk = cfg.vol_scale_base_risk / math.sqrt(vr)
        risk = max(cfg.vol_scale_min_risk, min(cfg.vol_scale_max_risk, risk))
        return risk, vol_ratio_atr

    # Default tiered mode
    for max_ratio, risk in VOL_SCALE_TIERS:
        if vol_ratio_atr < max_ratio:
            return risk, vol_ratio_atr
    return cfg.vol_scale_min_risk, vol_ratio_atr


def calc_position_size(capital: float, risk_pct: float, sl_distance: float) -> float:
    if sl_distance <= 0:
        return 0.0
    return (capital * risk_pct) / sl_distance


# ── Core simulation ──

def run_simulation(
    df_1h: pd.DataFrame,
    feat_4h: pd.DataFrame,
    feat_2h: pd.DataFrame,
    ind_4h: dict[str, np.ndarray],
    ind_2h: dict[str, np.ndarray],
    df_4h: pd.DataFrame,
    df_2h: pd.DataFrame,
    daily_feat: pd.DataFrame,
    model: dict[str, Any],
    cfg: BacktestConfig | None = None,
    # Legacy kwargs (kept for backward compat with backtest.py)
    capital: float = 10_000.0,
    fee_rt: float = 0.0012,
    slippage_bps: float = 0.0,
    compound: bool = True,
) -> list[dict[str, Any]]:
    """Run full engine simulation over 1H candles. Returns list of trade dicts."""

    if cfg is None:
        cfg = BacktestConfig(
            capital=capital, fee_rt=fee_rt,
            slippage_bps=slippage_bps, compound=compound,
        )

    state = SimState(capital=cfg.capital, initial_capital=cfg.capital)

    # Apply threshold overrides (clone model so we don't mutate input)
    long_cfg = dict(model["engines"]["long"])
    short_cfg = dict(model["engines"]["short"])
    if cfg.long_threshold_override is not None:
        long_cfg["threshold"] = cfg.long_threshold_override
    if cfg.short_threshold_override is not None:
        short_cfg["threshold"] = cfg.short_threshold_override

    # Build timestamp lookup sets for 4H and 2H candle closes
    ts_4h_set = set(df_4h["timestamp"].values)
    ts_2h_set = set(df_2h["timestamp"].values)

    # Build feature lookups (timestamp -> row index)
    feat_4h_idx = {int(ts): i for i, ts in enumerate(feat_4h["timestamp"].values)}
    feat_2h_idx = {int(ts): i for i, ts in enumerate(feat_2h["timestamp"].values)}

    # Build daily feature lookup (utc_day string -> row)
    daily_by_day: dict[str, dict[str, float]] = {}
    for _, row in daily_feat.iterrows():
        daily_by_day[row["utc_day"]] = {
            "d_rsi": row.get("d_rsi", float("nan")),
            "d_adx": row.get("d_adx", float("nan")),
            "d_bbw": row.get("d_bbw", float("nan")),
            "d_atr_p": row.get("d_atr_p", float("nan")),
            "d_trend": row.get("d_trend", float("nan")),
        }

    # Pre-extract numpy arrays for 4H/2H indicator access
    atr14_4h = ind_4h["atr14"]
    vol_ratio_atr_4h = ind_4h["vol_ratio_atr"]

    atr14_2h = ind_2h["atr14"]
    vol_ratio_atr_2h = ind_2h["vol_ratio_atr"]

    # Map 4H/2H timestamps to their row index for indicator access
    idx_4h_map = {int(ts): i for i, ts in enumerate(df_4h["timestamp"].values)}
    idx_2h_map = {int(ts): i for i, ts in enumerate(df_2h["timestamp"].values)}

    feature_names = list(feat_4h.columns)

    n_candles = len(df_1h)
    ts_arr = df_1h["timestamp"].values.astype(np.int64)
    h_arr = df_1h["high"].values.astype(np.float64)
    l_arr = df_1h["low"].values.astype(np.float64)
    c_arr = df_1h["close"].values.astype(np.float64)

    for i in range(n_candles):
        ts = int(ts_arr[i])
        high = float(h_arr[i])
        low = float(l_arr[i])
        close = float(c_arr[i])
        dt = pd.Timestamp(ts, unit="ms", tz="UTC")
        utc_day = dt.strftime("%Y-%m-%d")

        # ── 1. Check open positions ──
        _check_position(state, state.long, "long", ts, high, low, close, cfg)
        _check_position(state, state.short, "short", ts, high, low, close, cfg)

        # ── 2. Evaluate LONG (4H candle close) ──
        if ts in ts_4h_set and ts in feat_4h_idx:
            _evaluate_entry(
                state, state.long, "long", ts, close, utc_day,
                feat_4h, feat_4h_idx, long_cfg, daily_by_day,
                atr14_4h, vol_ratio_atr_4h, idx_4h_map,
                cfg.long_sl_atr_mult, cfg.long_tp_atr_mult, None, None,
                LONG_CANDLE_HOURS, cfg,
            )

        # ── 3. Evaluate SHORT (2H candle close) ──
        if ts in ts_2h_set and ts in feat_2h_idx:
            if cfg.short_use_atr:
                _evaluate_entry(
                    state, state.short, "short", ts, close, utc_day,
                    feat_2h, feat_2h_idx, short_cfg, daily_by_day,
                    atr14_2h, vol_ratio_atr_2h, idx_2h_map,
                    cfg.short_sl_atr_mult, cfg.short_tp_atr_mult, None, None,
                    SHORT_CANDLE_HOURS, cfg,
                )
            else:
                _evaluate_entry(
                    state, state.short, "short", ts, close, utc_day,
                    feat_2h, feat_2h_idx, short_cfg, daily_by_day,
                    atr14_2h, vol_ratio_atr_2h, idx_2h_map,
                    None, None, cfg.short_sl_pct, cfg.short_tp_pct,
                    SHORT_CANDLE_HOURS, cfg,
                )

    # Close any remaining open positions at last close
    last_ts = int(ts_arr[-1])
    last_close = float(c_arr[-1])
    for eng, side in [(state.long, "long"), (state.short, "short")]:
        if eng.open_trade is not None:
            _close_trade(state, eng, side, last_ts, last_close, "end_of_data", cfg)

    return state.trades


def _check_position(
    state: SimState, eng: EngineState, side: str,
    ts: int, high: float, low: float, close: float,
    cfg: BacktestConfig,
) -> None:
    """Check if an open position hits SL, TP, or timeout."""
    trade = eng.open_trade
    if trade is None:
        return

    sl = trade["sl"]
    tp = trade["tp"]
    max_hold_hours = cfg.long_max_hold_hours if side == "long" else cfg.short_max_hold_hours
    max_hold_ms = max_hold_hours * MS_PER_HOUR

    # SL-first: check SL before TP (consistent with training labeling)
    if side == "long":
        sl_hit = low <= sl
        tp_hit = high >= tp
    else:
        sl_hit = high >= sl
        tp_hit = low <= tp

    if sl_hit:
        _close_trade(state, eng, side, ts, sl, "sl", cfg)
    elif tp_hit:
        _close_trade(state, eng, side, ts, tp, "tp", cfg)
    elif (ts - trade["entry_ts"]) >= max_hold_ms:
        _close_trade(state, eng, side, ts, close, "timeout", cfg)


def _close_trade(
    state: SimState, eng: EngineState, side: str,
    ts: int, exit_price: float, reason: str,
    cfg: BacktestConfig,
) -> None:
    """Close an open trade, compute PnL, apply cooldown."""
    trade = eng.open_trade
    if trade is None:
        return

    entry = trade["entry_price"]
    size = trade["size"]

    if side == "long":
        raw_pnl_pct = (exit_price - entry) / entry
    else:
        raw_pnl_pct = (entry - exit_price) / entry

    # PnL based on position size
    pnl_abs = size * (exit_price - entry) if side == "long" else size * (entry - exit_price)
    pnl_abs -= size * entry * cfg.fee_rt  # fees on notional

    is_loss = pnl_abs <= 0
    capital_before = state.capital

    if cfg.compound:
        state.capital += pnl_abs
        if state.capital < 0:
            state.capital = 0

    hold_hours = (ts - trade["entry_ts"]) / MS_PER_HOUR
    candle_hours = LONG_CANDLE_HOURS if side == "long" else SHORT_CANDLE_HOURS

    completed = {
        "id": trade["id"],
        "side": side,
        "entry_ts": trade["entry_ts"],
        "exit_ts": ts,
        "entry_price": round(entry, 2),
        "exit_price": round(exit_price, 2),
        "sl": round(trade["sl"], 2),
        "tp": round(trade["tp"], 2),
        "exit_reason": reason,
        "pnl_pct": round(raw_pnl_pct * 100, 4),
        "pnl_abs": round(pnl_abs, 2),
        "probability": round(trade["probability"], 4),
        "risk_pct_used": round(trade["risk_pct_used"], 4),
        "position_size": round(size, 6),
        "capital_at_entry": round(capital_before, 2),
        "capital_after": round(state.capital, 2),
        "hold_hours": round(hold_hours, 1),
    }
    state.trades.append(completed)

    # Post-close: cooldown, consecutive losses, consumed reset
    eng.open_trade = None
    eng.consumed = False

    if is_loss:
        eng.consecutive_losses += 1
        if eng.consecutive_losses >= MAX_CONSECUTIVE_LOSSES:
            state.paused_until = ts + PAUSE_HOURS * MS_PER_HOUR
            eng.consecutive_losses = 0
        cooldown_h = max(candle_hours, COOLDOWN_POST_LOSS_HOURS)
    else:
        eng.consecutive_losses = 0
        cooldown_h = candle_hours

    eng.cooldown_until = ts + int(cooldown_h * MS_PER_HOUR)


def _evaluate_entry(
    state: SimState, eng: EngineState, side: str,
    ts: int, close: float, utc_day: str,
    feat_df: pd.DataFrame, feat_idx: dict[int, int],
    ml_cfg: dict[str, Any], daily_by_day: dict[str, dict[str, float]],
    atr14_arr: np.ndarray, vol_ratio_atr_arr: np.ndarray,
    idx_map: dict[int, int],
    sl_atr_mult: float | None, tp_atr_mult: float | None,
    sl_pct: float | None, tp_pct: float | None,
    candle_hours: int, cfg: BacktestConfig,
) -> None:
    """Evaluate entry for one engine at a candle close."""

    # Guard: no open trade
    if eng.open_trade is not None:
        return

    # Guard: not paused
    if state.paused_until > ts and not cfg.disable_loss_pause:
        return

    # Guard: not in cooldown
    if eng.cooldown_until > ts and not cfg.disable_cooldowns:
        return

    # Guard: daily RSI filter (Exp D: disable_daily_rsi_filter skips this gate)
    daily = daily_by_day.get(utc_day)
    if daily is None:
        return
    d_rsi = daily.get("d_rsi", float("nan"))
    if math.isnan(d_rsi):
        return
    if not cfg.disable_daily_rsi_filter:
        if side == "long" and d_rsi <= DAILY_RSI_THRESHOLD:
            return
        if side == "short" and d_rsi >= DAILY_RSI_THRESHOLD:
            return

    # Get features for this timestamp
    row_idx = feat_idx.get(ts)
    if row_idx is None:
        return
    feat_row = feat_df.iloc[row_idx]
    features = {col: float(feat_row[col]) for col in feat_df.columns if col != "timestamp"}

    # ML prediction (apply cfg overrides for cap on risk multiplier)
    decision = should_take_trade(features, ml_cfg, ml_max_risk_mult=cfg.ml_max_risk_mult)

    if not decision["take"]:
        eng.ml_last_accepted = False
        return

    # Reject -> accept transition: reset consumed
    if not eng.ml_last_accepted and eng.consumed:
        eng.consumed = False
    eng.ml_last_accepted = True

    # Consumed check
    if eng.consumed and not cfg.disable_consumed:
        return

    # Get indicator values for sizing
    eng_idx = idx_map.get(ts)
    if eng_idx is None:
        return

    atr14 = float(atr14_arr[eng_idx])
    vr_atr = float(vol_ratio_atr_arr[eng_idx])

    if math.isnan(atr14) or atr14 <= 0:
        return

    # Vol-scale sizing
    risk_pct, vol_ratio = vol_scale_risk(vr_atr, cfg)

    # Risk multiplier: linear (baseline) or AFML CDF (Exp E)
    if cfg.sizing_mode == "afml":
        p = decision["probability"]
        # z-score from p (Bernoulli std under H0); map via standard-normal CDF
        # to a continuous size in (-1, 1). For p > 0.5 (taken), size > 0.
        var = max(p * (1 - p), 1e-9)
        z = (p - 0.5) / math.sqrt(var)
        size = 2.0 * (0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))) - 1.0
        # Scale size into [0, ml_max_risk_mult]. Size in ~(0, 1) for p > 0.5.
        risk_mult = max(0.0, min(size * cfg.ml_max_risk_mult, cfg.ml_max_risk_mult))
    else:
        risk_mult = decision["risk_multiplier"]

    final_risk = risk_pct * risk_mult

    # SL/TP
    if sl_atr_mult is not None:
        if side == "long":
            sl = close - atr14 * sl_atr_mult
            tp = close + atr14 * tp_atr_mult
        else:
            sl = close + atr14 * sl_atr_mult
            tp = close - atr14 * tp_atr_mult
        sl_distance = atr14 * sl_atr_mult
    else:
        # Fixed pct mode (SHORT default)
        sl = close * (1 + sl_pct)
        tp = close * (1 - tp_pct)
        sl_distance = close * sl_pct

    # Position size
    cap = state.capital if cfg.compound else state.initial_capital
    size = calc_position_size(cap, final_risk, sl_distance)
    if size <= 0:
        return

    # Apply slippage to entry
    slip = close * (cfg.slippage_bps / 10_000)
    entry_price = close + slip if side == "long" else close - slip

    # Open trade
    state.trade_counter += 1
    eng.open_trade = {
        "id": state.trade_counter,
        "entry_price": entry_price,
        "sl": sl,
        "tp": tp,
        "entry_ts": ts,
        "size": size,
        "probability": decision["probability"],
        "risk_pct_used": final_risk,
    }
    eng.consumed = True

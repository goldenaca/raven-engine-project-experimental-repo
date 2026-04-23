import { VolScaleTier } from './types';

// ─── Symbol ────────────────────────────────────────────────────
export const SYMBOL = 'BTC/USDT';

// ─── Scheduler ─────────────────────────────────────────────────
export const CRON_INTERVAL = '*/5 * * * *';
export const CANDLE_CLOSE_WINDOW_MINUTES = 5;

// ─── LONG Engine (4H) ─────────────────────────────────────────
export const LONG_CANDLE_HOURS = 4;
export const LONG_EMA_FAST_PERIOD = 21;
export const LONG_EMA_SLOW_PERIOD = 50;
export const LONG_ATR_PERIOD = 14;
export const LONG_SL_ATR_MULT = 2.0;
export const LONG_TP_ATR_MULT = 8.0;
export const LONG_MAX_HOLD_CANDLES = 6;
export const LONG_MAX_HOLD_HOURS = LONG_MAX_HOLD_CANDLES * LONG_CANDLE_HOURS; // 24H — aligned with ML training horizon

// ─── SHORT Engine (2H) ────────────────────────────────────────
export const SHORT_CANDLE_HOURS = 2;
export const SHORT_EMA_PERIOD = 21;
export const SHORT_SL_PCT = 0.03;
export const SHORT_TP_PCT = 0.06;
export const SHORT_MAX_HOLD_CANDLES = 8;
export const SHORT_MAX_HOLD_HOURS = SHORT_MAX_HOLD_CANDLES * SHORT_CANDLE_HOURS; // 16H — aligned with ML training horizon

// ─── Daily RSI (HTF Filter) ───────────────────────────────────
export const DAILY_RSI_PERIOD = 14;
export const DAILY_RSI_LONG_THRESHOLD = 50;
export const DAILY_RSI_SHORT_THRESHOLD = 50;
export const DAILY_CANDLES_AMOUNT = 40;

// ─── MACD ─────────────────────────────────────────────────────
export const MACD_FAST_PERIOD = 12;
export const MACD_SLOW_PERIOD = 26;
export const MACD_SIGNAL_PERIOD = 9;

// ─── Vol-Scale Position Sizing ─────────────────────────────────
export const VOL_ATR_FAST_PERIOD = 7;
export const VOL_ATR_AVG_PERIOD = 30;
export const FIXED_RISK_PCT = 0.02;

export const VOL_SCALE_TIERS: VolScaleTier[] = [
  { maxRatio: 0.8, risk: 0.03 },   // Low vol    -> 3%
  { maxRatio: 1.0, risk: 0.025 },  // Below avg  -> 2.5%
  { maxRatio: 1.2, risk: 0.02 },   // Normal     -> 2%
  { maxRatio: 1.5, risk: 0.015 },  // Elevated   -> 1.5%
  { maxRatio: Infinity, risk: 0.01 }, // High vol -> 1%
];

// ─── Order Execution ───────────────────────────────────────────
export const LIMIT_WAIT_MS = 180_000;         // 3 minutes to fill limit
export const LIMIT_CHECK_INTERVAL_MS = 15_000; // Check fill every 15s

// ─── Risk Management ──────────────────────────────────────────
export const COOLDOWN_POST_LOSS_HOURS = 2;
export const MAX_CONSECUTIVE_LOSSES = 5;
export const PAUSE_HOURS = 12;
export const LONG_COOLDOWN_CANDLE_HOURS = LONG_CANDLE_HOURS;   // 4H (1 candle)
export const SHORT_COOLDOWN_CANDLE_HOURS = SHORT_CANDLE_HOURS; // 2H (1 candle)

// ─── Candle Fetching ──────────────────────────────────────────
// 130 covers EMA(100) warm-up + ATR%-SMA30 + engine logic context.
export const HOURLY_CANDLES_AMOUNT = 300;
export const INDICATOR_CANDLES_AMOUNT = 130;

// ─── Slippage Monitoring ──────────────────────────────────────
export const SLIPPAGE_BPS_MULTIPLIER = 10_000;

// ─── Capital Guard ─────────────────────────────────────────────
// Minimum USDT balance required to attempt an entry. Below this, engines abort
// gracefully (log + skip event, no Binance call). Protects against 0-balance
// edge cases (fresh account, drained capital, API glitches returning 0).
// Binance BTC/USDT futures min notional is ~20 USDT; keep 10 as lower bound
// so any real-world capital clears this check, while sub-dust balances don't.
export const MIN_NOTIONAL_USDT = 10;

// ─── ML Meta-Labeler ──────────────────────────────────────────
export const ML_THRESHOLD_LONG = 0.58;
export const ML_THRESHOLD_SHORT = 0.55;
export const ML_MAX_RISK_MULTIPLIER = 2.0;
// NaN feature tolerance. If >= this many features come out NaN (e.g. warmup not
// ready, data gap, indicator divergence), hard-reject the trade. 1-2 NaN are
// substituted with 0 (≈ feature mean post-scaling) and logged as a warning.
// 29 features, 3-threshold = ~10% missing tolerance; tighten to 2 if live logs
// show too many 'some NaN substituted' warnings on real candles.
export const ML_MAX_NAN_FEATURES = 3;

// ML feature-extraction periods (engine timeframe)
export const ML_EMA_LONG_PERIOD = 100;
export const ML_RSI_FAST_PERIOD = 7;
export const ML_ADX_PERIOD = 14;
export const ML_BB_PERIOD = 20;
export const ML_BB_STDDEV = 2;
export const ML_STOCH_K_PERIOD = 14;
export const ML_STOCH_D_PERIOD = 3;
export const ML_VOLUME_SMA_PERIOD = 20;
export const ML_REALIZED_VOL_LOOKBACK = 10;
export const ML_ABOVE_E21_LOOKBACK = 5;
export const ML_ROC_FAST_PERIOD = 5;
export const ML_ROC_SLOW_PERIOD = 10;
export const ML_SLOPE_LOOKBACK = 3;
export const ML_DIVERGENCE_LOOKBACK = 5;
export const ML_ATR_CHANGE_LOOKBACK = 3;

// Daily-cache indicator periods (for ML features d_adx, d_bbw, d_atr_p, d_trend)
export const DAILY_ADX_PERIOD = 14;
export const DAILY_BB_PERIOD = 20;
export const DAILY_BB_STDDEV = 2;
export const DAILY_ATR_PERIOD = 14;
export const DAILY_EMA_PERIOD = 21;

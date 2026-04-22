import { OHLCV } from '../types';
import { DailyCache } from './types';
import {
  calcEMA,
  calcATR,
  calcSMA,
  calcRSI,
  calcMACD,
  calcADX,
  calcBB,
  calcStochastic,
  calcROC,
} from '../indicators/calculator';
import {
  LONG_EMA_FAST_PERIOD,
  LONG_EMA_SLOW_PERIOD,
  LONG_ATR_PERIOD,
  VOL_ATR_AVG_PERIOD,
  DAILY_RSI_PERIOD,
  MACD_FAST_PERIOD,
  MACD_SLOW_PERIOD,
  MACD_SIGNAL_PERIOD,
  ML_EMA_LONG_PERIOD,
  ML_RSI_FAST_PERIOD,
  ML_ADX_PERIOD,
  ML_BB_PERIOD,
  ML_BB_STDDEV,
  ML_STOCH_K_PERIOD,
  ML_STOCH_D_PERIOD,
  ML_VOLUME_SMA_PERIOD,
  ML_REALIZED_VOL_LOOKBACK,
  ML_ABOVE_E21_LOOKBACK,
  ML_ROC_FAST_PERIOD,
  ML_ROC_SLOW_PERIOD,
  ML_SLOPE_LOOKBACK,
  ML_DIVERGENCE_LOOKBACK,
  ML_ATR_CHANGE_LOOKBACK,
} from '../constants';

// Must match ml/train_model.py FEATURE_NAMES exactly.
export const FEATURE_NAMES: readonly string[] = [
  'rsi14', 'rsi7', 'adx', 'dip', 'din', 'sk',
  'mhist_norm',
  'bbw', 'bb_pos', 'atr_p', 'vol_ratio_atr',
  'vr',
  'dist_e21', 'dist_e50', 'dist_e100',
  'e21s', 'roc5',
  'body_pct',
  'd_rsi', 'd_adx', 'd_bbw', 'd_atr_p',
  'realized_vol', 'above_e21_count', 'divergence', 'atr_change',
  'd_trend', 'roc10', 'hour',
] as const;

export function extractFeatures(
  candles: OHLCV[],
  daily: DailyCache,
): Record<string, number> {
  const closes = candles.map((c) => c.close);
  const last = candles.length - 1;

  const ema21 = calcEMA(closes, LONG_EMA_FAST_PERIOD);
  const ema50 = calcEMA(closes, LONG_EMA_SLOW_PERIOD);
  const ema100 = calcEMA(closes, ML_EMA_LONG_PERIOD);
  const atr14 = calcATR(candles, LONG_ATR_PERIOD);
  const atrP = atr14.map((v, i) =>
    isNaN(v) || candles[i].close <= 0 ? NaN : (v / candles[i].close) * 100,
  );
  const atrPSma30 = calcSMA(atrP, VOL_ATR_AVG_PERIOD);
  const rsi14 = calcRSI(closes, DAILY_RSI_PERIOD);
  const rsi7 = calcRSI(closes, ML_RSI_FAST_PERIOD);
  const { histogram: mhist } = calcMACD(closes, MACD_FAST_PERIOD, MACD_SLOW_PERIOD, MACD_SIGNAL_PERIOD);
  const bb = calcBB(closes, ML_BB_PERIOD, ML_BB_STDDEV);
  const { adx, diPlus, diMinus } = calcADX(candles, ML_ADX_PERIOD);
  // Training uses `ta.momentum.StochasticOscillator.stoch()` which returns RAW
  // %K (not SMA-smoothed). Our calcStochastic's `k` field is raw %K; `d` is the
  // SMA-smoothed version used for display. For training-inference parity we
  // MUST use `k`. Previously used `d` which caused up to 50-point drift on
  // this feature — see backend/tests/python-parity.test.ts diagnostic.
  const { k: sk } = calcStochastic(candles, ML_STOCH_K_PERIOD, ML_STOCH_D_PERIOD);
  const volumes = candles.map((c) => c.volume);
  const volSma = calcSMA(volumes, ML_VOLUME_SMA_PERIOD);
  const roc5 = calcROC(closes, ML_ROC_FAST_PERIOD);
  const roc10 = calcROC(closes, ML_ROC_SLOW_PERIOD);

  const close = closes[last];
  const priceOk = (v: number): number => v > 0 ? v : NaN;
  const pct = (num: number, den: number): number => (den > 0 ? (num / den) * 100 : NaN);

  const distE21 = pct(close - ema21[last], ema21[last]);
  const distE50 = pct(close - ema50[last], ema50[last]);
  const distE100 = pct(close - ema100[last], ema100[last]);

  // EMA21 slope (% change over ML_SLOPE_LOOKBACK bars)
  const ema21Prev = ema21[last - ML_SLOPE_LOOKBACK];
  const e21s = ema21Prev > 0 ? ((ema21[last] - ema21Prev) / ema21Prev) * 100 : NaN;

  // Body %
  const bodyPct = pct(Math.abs(close - candles[last].open), priceOk(close));

  // Realized volatility: std of 1-bar PERCENT returns over last N bars.
  // Returns multiplied by 100 to match the Python trainer (percent scale).
  // This MUST stay in sync with ml/train_model.py compute_engine_indicators.
  const rvStart = last - ML_REALIZED_VOL_LOOKBACK + 1;
  let realizedVol = NaN;
  if (rvStart > 0) {
    const rets: number[] = [];
    for (let i = rvStart; i <= last; i++) {
      const prev = closes[i - 1];
      if (prev > 0) rets.push(((closes[i] - prev) / prev) * 100);
    }
    if (rets.length === ML_REALIZED_VOL_LOOKBACK) {
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / rets.length;
      realizedVol = Math.sqrt(variance);
    }
  }

  // Count of last N bars with close > EMA21 (NaN if EMA21 warmup not ready in window)
  let aboveCount = NaN;
  const windowStart = last - ML_ABOVE_E21_LOOKBACK + 1;
  if (windowStart >= 0) {
    let ok = true;
    let c = 0;
    for (let i = windowStart; i <= last; i++) {
      if (isNaN(ema21[i])) { ok = false; break; }
      if (closes[i] > ema21[i]) c++;
    }
    aboveCount = ok ? c : NaN;
  }

  // Divergence: 1 if price dir != macd-hist dir over last 5 bars, else 0
  let divergence = NaN;
  const divIdx = last - ML_DIVERGENCE_LOOKBACK;
  if (divIdx >= 0 && !isNaN(mhist[last]) && !isNaN(mhist[divIdx])) {
    const priceDir = Math.sign(close - closes[divIdx]);
    const histDir = Math.sign(mhist[last] - mhist[divIdx]);
    divergence = priceDir === histDir ? 0 : 1;
  }

  // ATR% change vs 3 bars ago
  const atrPPrev = atrP[last - ML_ATR_CHANGE_LOOKBACK];
  const atrChange = atrPPrev > 0 ? ((atrP[last] - atrPPrev) / atrPPrev) * 100 : NaN;

  const volRatioAtr = atrPSma30[last] > 0 ? atrP[last] / atrPSma30[last] : NaN;
  const mhistNorm = close > 0 ? (mhist[last] / close) * 10000 : NaN;
  const vr = volSma[last] > 0 ? volumes[last] / volSma[last] : NaN;

  const bbRange = bb.upper[last] - bb.lower[last];
  const bbPos = bbRange > 0 ? (close - bb.lower[last]) / bbRange : 0.5;

  const hour = new Date(candles[last].timestamp).getUTCHours();

  return {
    rsi14: rsi14[last],
    rsi7: rsi7[last],
    adx: adx[last],
    dip: diPlus[last],
    din: diMinus[last],
    sk: sk[last],
    mhist_norm: mhistNorm,
    bbw: bb.width[last],
    bb_pos: bbPos,
    atr_p: atrP[last],
    vol_ratio_atr: volRatioAtr,
    vr,
    dist_e21: distE21,
    dist_e50: distE50,
    dist_e100: distE100,
    e21s,
    roc5: roc5[last],
    body_pct: bodyPct,
    d_rsi: daily.d_rsi,
    d_adx: daily.d_adx,
    d_bbw: daily.d_bbw,
    d_atr_p: daily.d_atr_p,
    realized_vol: realizedVol,
    above_e21_count: aboveCount,
    divergence,
    atr_change: atrChange,
    d_trend: daily.d_trend,
    roc10: roc10[last],
    hour,
  };
}

import { describe, it, expect } from 'vitest';
import { extractFeatures, FEATURE_NAMES } from '../src/ml/features';
import { OHLCV } from '../src/types';
import { DailyCache } from '../src/ml/types';

function buildCandles(n: number, trend: 'up' | 'down' | 'flat'): OHLCV[] {
  const candles: OHLCV[] = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const step = trend === 'up' ? 0.5 : trend === 'down' ? -0.5 : 0;
    // light sinusoidal noise so indicators have variance
    const noise = Math.sin(i / 3) * 0.2;
    const prev = price;
    price = price + step + noise;
    candles.push({
      timestamp: i * 3_600_000,
      open: prev,
      high: Math.max(prev, price) + 0.3,
      low: Math.min(prev, price) - 0.3,
      close: price,
      volume: 100 + (i % 5) * 10,
    });
  }
  return candles;
}

const DAILY: DailyCache = { d_rsi: 55, d_adx: 25, d_bbw: 2, d_atr_p: 1.5, d_trend: 3 };

describe('extractFeatures', () => {
  it('returns exactly the 29 FEATURE_NAMES keys', () => {
    const candles = buildCandles(130, 'up');
    const feats = extractFeatures(candles, DAILY);
    expect(Object.keys(feats).sort()).toEqual([...FEATURE_NAMES].sort());
    expect(FEATURE_NAMES).toHaveLength(29);
  });

  it('produces non-NaN values for the core features on a 130-bar uptrend', () => {
    const candles = buildCandles(130, 'up');
    const feats = extractFeatures(candles, DAILY);
    const core = ['rsi14', 'rsi7', 'adx', 'dip', 'din', 'sk', 'atr_p', 'bbw', 'bb_pos',
      'dist_e21', 'dist_e50', 'dist_e100', 'e21s', 'roc5', 'roc10',
      'body_pct', 'realized_vol', 'above_e21_count', 'divergence', 'atr_change',
      'vol_ratio_atr', 'vr', 'mhist_norm'];
    for (const name of core) {
      expect(isNaN(feats[name])).toBe(false);
    }
  });

  it('dist_e21 > 0 on a rising series', () => {
    const candles = buildCandles(130, 'up');
    const feats = extractFeatures(candles, DAILY);
    expect(feats.dist_e21).toBeGreaterThan(0);
  });

  it('dist_e21 < 0 on a falling series', () => {
    const candles = buildCandles(130, 'down');
    const feats = extractFeatures(candles, DAILY);
    expect(feats.dist_e21).toBeLessThan(0);
  });

  it('propagates daily cache values', () => {
    const candles = buildCandles(130, 'flat');
    const feats = extractFeatures(candles, DAILY);
    expect(feats.d_rsi).toBe(55);
    expect(feats.d_adx).toBe(25);
    expect(feats.d_bbw).toBe(2);
    expect(feats.d_atr_p).toBe(1.5);
    expect(feats.d_trend).toBe(3);
  });

  it('hour is the UTC hour of the last candle timestamp', () => {
    const candles = buildCandles(130, 'flat');
    const feats = extractFeatures(candles, DAILY);
    const expected = new Date(candles[candles.length - 1].timestamp).getUTCHours();
    expect(feats.hour).toBe(expected);
  });

  it('above_e21_count is between 0 and 5 inclusive', () => {
    const candles = buildCandles(130, 'up');
    const feats = extractFeatures(candles, DAILY);
    expect(feats.above_e21_count).toBeGreaterThanOrEqual(0);
    expect(feats.above_e21_count).toBeLessThanOrEqual(5);
  });

  it('divergence is 0 or 1', () => {
    const candles = buildCandles(130, 'up');
    const feats = extractFeatures(candles, DAILY);
    expect([0, 1]).toContain(feats.divergence);
  });
});

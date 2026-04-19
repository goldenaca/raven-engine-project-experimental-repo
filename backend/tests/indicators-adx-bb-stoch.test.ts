import { describe, it, expect } from 'vitest';
import { calcADX, calcBB, calcStochastic, calcROC } from '../src/indicators/calculator';
import { OHLCV } from '../src/types';

function makeCandles(closes: number[]): OHLCV[] {
  return closes.map((c, i) => ({
    timestamp: i * 3_600_000,
    open: c,
    high: c * 1.01,
    low: c * 0.99,
    close: c,
    volume: 100,
  }));
}

describe('calcADX', () => {
  it('returns same-length arrays NaN-padded', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i);
    const candles = makeCandles(closes);
    const { adx, diPlus, diMinus } = calcADX(candles, 14);
    expect(adx).toHaveLength(60);
    expect(diPlus).toHaveLength(60);
    expect(diMinus).toHaveLength(60);
    // Warm-up: first 2*period-1 = 27 values are NaN
    for (let i = 0; i < 27; i++) expect(isNaN(adx[i])).toBe(true);
    expect(isNaN(adx[27])).toBe(false);
  });

  it('detects strong uptrend as DI+ > DI-', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i * 2);
    const candles = makeCandles(closes);
    const { diPlus, diMinus } = calcADX(candles, 14);
    expect(diPlus[59]).toBeGreaterThan(diMinus[59]);
  });
});

describe('calcBB', () => {
  it('returns same-length arrays with correct widths', () => {
    const closes = Array.from({ length: 30 }, () => 100);
    const bb = calcBB(closes, 20, 2);
    expect(bb.upper).toHaveLength(30);
    expect(bb.middle).toHaveLength(30);
    expect(bb.lower).toHaveLength(30);
    expect(bb.width).toHaveLength(30);
    // constant series -> width = 0
    expect(bb.width[29]).toBeCloseTo(0, 10);
    expect(bb.middle[29]).toBeCloseTo(100);
  });

  it('NaN warm-up for first period-1 values', () => {
    const closes = Array.from({ length: 30 }, (_, i) => i + 1);
    const bb = calcBB(closes, 20, 2);
    for (let i = 0; i < 19; i++) expect(isNaN(bb.middle[i])).toBe(true);
    expect(isNaN(bb.middle[19])).toBe(false);
  });
});

describe('calcStochastic', () => {
  it('returns K near 100 when close is at max', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    const candles = makeCandles(closes);
    const { k } = calcStochastic(candles, 14, 3);
    expect(k[19]).toBeGreaterThan(90);
  });

  it('returns same-length arrays NaN-padded', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    const candles = makeCandles(closes);
    const { k, d } = calcStochastic(candles, 14, 3);
    expect(k).toHaveLength(20);
    expect(d).toHaveLength(20);
    expect(isNaN(k[12])).toBe(true);
    expect(isNaN(k[13])).toBe(false);
  });
});

describe('calcROC', () => {
  it('computes percentage change over period', () => {
    const closes = [100, 101, 102, 103, 104, 110]; // +10% over 5 bars vs closes[0]
    const roc = calcROC(closes, 5);
    expect(roc).toHaveLength(6);
    expect(isNaN(roc[4])).toBe(true);
    expect(roc[5]).toBeCloseTo(10, 6);
  });

  it('returns NaN for indices before period', () => {
    const closes = [100, 110];
    const roc = calcROC(closes, 5);
    expect(isNaN(roc[0])).toBe(true);
    expect(isNaN(roc[1])).toBe(true);
  });
});

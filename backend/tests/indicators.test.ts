import { describe, it, expect } from 'vitest';
import { calcEMA, calcATR, calcRSI, calcSMA, calcMACD } from '../src/indicators/calculator';
import { OHLCV } from '../src/types';

function makeCandles(closes: number[]): OHLCV[] {
  return closes.map((c, i) => ({
    timestamp: i * 3600000,
    open: c - 1,
    high: c + 2,
    low: c - 2,
    close: c,
    volume: 100,
  }));
}

describe('calcEMA', () => {
  it('returns same length as input', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result = calcEMA(values, 3);
    expect(result.length).toBe(values.length);
  });

  it('has no NaN warmup — seeds y[0] = x[0] to match pandas ewm(adjust=False)', () => {
    const values = [1, 2, 3, 4, 5];
    const result = calcEMA(values, 3);
    expect(result[0]).toBe(1);  // seed
    expect(result.every((v) => !isNaN(v))).toBe(true);
  });

  it('first value equals the first input (no SMA seed — pandas ewm semantics)', () => {
    const values = [10, 20, 30, 40, 50];
    const result = calcEMA(values, 3);
    // alpha = 2/(3+1) = 0.5
    expect(result[0]).toBe(10);
    expect(result[1]).toBe(0.5 * 20 + 0.5 * 10);  // 15
    expect(result[2]).toBe(0.5 * 30 + 0.5 * 15);  // 22.5
  });

  it('produces valid output even when input shorter than period', () => {
    const values = [1, 2];
    const result = calcEMA(values, 5);
    // alpha = 2/6 = 1/3
    expect(result[0]).toBe(1);
    expect(result[1]).toBeCloseTo(1 + (1 / 3) * (2 - 1), 10);
  });

  it('returns all NaN for empty input', () => {
    const result = calcEMA([], 5);
    expect(result.length).toBe(0);
  });

  it('carries forward the last valid value through NaN inputs (pandas ewm NaN handling)', () => {
    const values = [1, 2, NaN, 4];
    const result = calcEMA(values, 3);
    expect(result[0]).toBe(1);
    expect(result[1]).toBe(1.5);     // alpha=0.5
    expect(result[2]).toBe(1.5);     // NaN input → carry forward
    expect(result[3]).toBe(0.5 * 4 + 0.5 * 1.5);  // 2.75
  });
});

describe('calcSMA', () => {
  it('returns same length as input', () => {
    const values = [10, 20, 30, 40, 50];
    const result = calcSMA(values, 3);
    expect(result.length).toBe(values.length);
  });

  it('first valid value at index period-1', () => {
    const values = [10, 20, 30, 40, 50];
    const result = calcSMA(values, 3);
    expect(result[0]).toBeNaN();
    expect(result[1]).toBeNaN();
    expect(result[2]).toBe(20);
    expect(result[3]).toBe(30);
    expect(result[4]).toBe(40);
  });
});

describe('calcMACD', () => {
  const closes = Array.from({ length: 50 }, (_, i) => 100 + i * 0.5);

  it('returns same length arrays as input', () => {
    const { macd, signal, histogram } = calcMACD(closes);
    expect(macd.length).toBe(closes.length);
    expect(signal.length).toBe(closes.length);
    expect(histogram.length).toBe(closes.length);
  });

  it('NaN-pads MACD for first slow-1 indices', () => {
    const { macd } = calcMACD(closes, 12, 26, 9);
    for (let i = 0; i < 25; i++) {
      expect(macd[i]).toBeNaN();
    }
    expect(macd[25]).not.toBeNaN();
  });

  it('NaN-pads signal for first slow-1 indices (matches MACD warmup — no extra signalPeriod warmup under pandas ewm)', () => {
    const { signal } = calcMACD(closes, 12, 26, 9);
    // Signal EMA inherits pandas ewm semantics: valid from the first valid MACD bar.
    for (let i = 0; i < 25; i++) {
      expect(signal[i]).toBeNaN();
    }
    expect(signal[25]).not.toBeNaN();
  });

  it('histogram = macd - signal where both valid', () => {
    const { macd, signal, histogram } = calcMACD(closes);
    for (let i = 33; i < closes.length; i++) {
      expect(histogram[i]).toBeCloseTo(macd[i] - signal[i], 10);
    }
  });

  it('all-up series produces positive MACD (fast EMA > slow EMA)', () => {
    const upSeries = Array.from({ length: 50 }, (_, i) => 100 + i);
    const { macd } = calcMACD(upSeries);
    const validMacd = macd.filter((v) => !isNaN(v));
    validMacd.forEach((v) => expect(v).toBeGreaterThan(0));
  });
});

describe('calcATR', () => {
  it('returns same length as candles', () => {
    const candles = makeCandles([100, 102, 104, 103, 105, 107, 108, 106, 109, 110]);
    const result = calcATR(candles, 3);
    expect(result.length).toBe(candles.length);
  });

  it('pads first period elements with NaN', () => {
    const candles = makeCandles([100, 102, 104, 103, 105, 107]);
    const result = calcATR(candles, 3);
    expect(result[0]).toBeNaN();
    expect(result[1]).toBeNaN();
    expect(result[2]).toBeNaN();
    expect(result[3]).not.toBeNaN();
  });

  it('ATR values are positive', () => {
    const candles = makeCandles([100, 98, 102, 97, 105, 103, 108, 106, 110, 112]);
    const result = calcATR(candles, 3);
    const validValues = result.filter((v) => !isNaN(v));
    expect(validValues.length).toBeGreaterThan(0);
    validValues.forEach((v) => expect(v).toBeGreaterThan(0));
  });
});

describe('calcRSI', () => {
  it('returns same length as input', () => {
    const closes = [44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84,
      46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41];
    const result = calcRSI(closes, 14);
    expect(result.length).toBe(closes.length);
  });

  it('pads first period elements with NaN', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    const result = calcRSI(closes, 14);
    for (let i = 0; i <= 13; i++) {
      expect(result[i]).toBeNaN();
    }
    expect(result[14]).not.toBeNaN();
  });

  it('RSI between 0 and 100', () => {
    const closes = [100, 102, 99, 103, 97, 105, 101, 108, 95, 110, 100, 105, 98, 107, 103, 109];
    const result = calcRSI(closes, 5);
    const validValues = result.filter((v) => !isNaN(v));
    validValues.forEach((v) => {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    });
  });

  it('returns 100 for all-up series', () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    const result = calcRSI(closes, 14);
    expect(result[14]).toBe(100);
  });
});

import { describe, it, expect } from 'vitest';
import { calculateRisk, calculatePositionSize } from '../src/risk/sizer';

describe('calculateRisk (vol-scale)', () => {
  const close = 50000;
  const atrAvg30 = 2.0;

  it('returns 3% when vol_ratio < 0.8', () => {
    const atr7 = close * 0.015 / 100;
    const { riskPct, volRatio } = calculateRisk(atr7, close, atrAvg30);
    expect(volRatio).toBeLessThan(0.8);
    expect(riskPct).toBe(0.03);
  });

  it('returns 2.5% when vol_ratio 0.8-1.0', () => {
    const atrPct = atrAvg30 * 0.9;
    const atr7 = (atrPct / 100) * close;
    const { riskPct, volRatio } = calculateRisk(atr7, close, atrAvg30);
    expect(volRatio).toBeGreaterThanOrEqual(0.8);
    expect(volRatio).toBeLessThan(1.0);
    expect(riskPct).toBe(0.025);
  });

  it('returns 2% when vol_ratio 1.0-1.2', () => {
    const atrPct = atrAvg30 * 1.1;
    const atr7 = (atrPct / 100) * close;
    const { riskPct, volRatio } = calculateRisk(atr7, close, atrAvg30);
    expect(volRatio).toBeGreaterThanOrEqual(1.0);
    expect(volRatio).toBeLessThan(1.2);
    expect(riskPct).toBe(0.02);
  });

  it('returns 1.5% when vol_ratio 1.2-1.5', () => {
    const atrPct = atrAvg30 * 1.3;
    const atr7 = (atrPct / 100) * close;
    const { riskPct, volRatio } = calculateRisk(atr7, close, atrAvg30);
    expect(volRatio).toBeGreaterThanOrEqual(1.2);
    expect(volRatio).toBeLessThan(1.5);
    expect(riskPct).toBe(0.015);
  });

  it('returns 1% when vol_ratio >= 1.5', () => {
    const atrPct = atrAvg30 * 2.0;
    const atr7 = (atrPct / 100) * close;
    const { riskPct, volRatio } = calculateRisk(atr7, close, atrAvg30);
    expect(volRatio).toBeGreaterThanOrEqual(1.5);
    expect(riskPct).toBe(0.01);
  });
});

describe('calculatePositionSize', () => {
  it('LONG: size = (capital * risk%) / (2 * ATR) — returns BTC amount', () => {
    const capital = 10000;
    const riskPct = 0.02;
    const atr14 = 2000;
    const slDistanceAbs = 2 * atr14;
    const size = calculatePositionSize(capital, riskPct, slDistanceAbs);
    expect(size).toBeCloseTo(0.05, 4);
  });

  it('SHORT: size = (capital * risk%) / (entry * 0.03) — returns BTC amount', () => {
    const capital = 10000;
    const riskPct = 0.02;
    const entry = 50000;
    const slDistanceAbs = entry * 0.03;
    const size = calculatePositionSize(capital, riskPct, slDistanceAbs);
    expect(size).toBeCloseTo(0.1333, 3);
  });

  it('larger risk % gives larger position', () => {
    const capital = 10000;
    const slAbs = 1500;
    const small = calculatePositionSize(capital, 0.01, slAbs);
    const large = calculatePositionSize(capital, 0.03, slAbs);
    expect(large).toBeGreaterThan(small);
  });

  it('throws on slDistanceAbs = 0 (prevents Infinity)', () => {
    expect(() => calculatePositionSize(10000, 0.02, 0)).toThrow(/slDistanceAbs/);
  });

  it('throws on NaN slDistanceAbs', () => {
    expect(() => calculatePositionSize(10000, 0.02, NaN)).toThrow(/slDistanceAbs/);
  });

  it('throws on negative slDistanceAbs', () => {
    expect(() => calculatePositionSize(10000, 0.02, -100)).toThrow(/slDistanceAbs/);
  });

  it('throws on capital = 0', () => {
    expect(() => calculatePositionSize(0, 0.02, 1000)).toThrow(/capital/);
  });

  it('throws on NaN capital', () => {
    expect(() => calculatePositionSize(NaN, 0.02, 1000)).toThrow(/capital/);
  });

  it('throws on Infinity capital', () => {
    expect(() => calculatePositionSize(Infinity, 0.02, 1000)).toThrow(/capital/);
  });

  it('throws on riskPct = 0', () => {
    expect(() => calculatePositionSize(10000, 0, 1000)).toThrow(/riskPct/);
  });

  it('throws on riskPct > 10% (safety ceiling)', () => {
    expect(() => calculatePositionSize(10000, 0.11, 1000)).toThrow(/riskPct/);
  });

  it('throws on NaN riskPct', () => {
    expect(() => calculatePositionSize(10000, NaN, 1000)).toThrow(/riskPct/);
  });
});

describe('calculateRisk input validation', () => {
  it('throws on NaN atr7', () => {
    expect(() => calculateRisk(NaN, 50000, 2)).toThrow(/atr7/);
  });

  it('throws on zero close', () => {
    expect(() => calculateRisk(500, 0, 2)).toThrow(/close/);
  });

  it('throws on negative atrAvg30', () => {
    expect(() => calculateRisk(500, 50000, -1)).toThrow(/atrAvg30/);
  });

  it('accepts atrAvg30 = 0 (neutral vol ratio)', () => {
    const { riskPct, volRatio } = calculateRisk(500, 50000, 0);
    expect(volRatio).toBe(1.0);
    expect(riskPct).toBeGreaterThan(0);
  });
});

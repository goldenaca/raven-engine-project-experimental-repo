import { describe, it, expect } from 'vitest';
import { predictProba } from '../src/ml/predictor';
import { EngineMLConfig } from '../src/ml/types';

function makeCfg(partial: Partial<EngineMLConfig> = {}): EngineMLConfig {
  return {
    feature_names: ['a', 'b'],
    scaler_mean: [0, 0],
    scaler_scale: [1, 1],
    coefficients: [1, -1],
    intercept: 0,
    threshold: 0.5,
    ...partial,
  };
}

describe('predictProba', () => {
  it('returns sigmoid(0) = 0.5 when z=0', () => {
    const cfg = makeCfg();
    const { probability, nanCount } = predictProba({ a: 0, b: 0 }, cfg);
    expect(probability).toBeCloseTo(0.5, 10);
    expect(nanCount).toBe(0);
  });

  it('matches Python sigmoid within 1e-10 on known input', () => {
    const cfg = makeCfg({ coefficients: [0.5, -0.3], intercept: 0.1 });
    // z = 0.1 + 0.5*2 + (-0.3)*1 = 0.1 + 1.0 - 0.3 = 0.8 → sigmoid(0.8) ≈ 0.689974481
    const { probability } = predictProba({ a: 2, b: 1 }, cfg);
    const expected = 1 / (1 + Math.exp(-0.8));
    expect(probability).toBeCloseTo(expected, 10);
  });

  it('scales features with mean and scale', () => {
    const cfg = makeCfg({
      scaler_mean: [10, 20],
      scaler_scale: [2, 4],
      coefficients: [1, 0],
      intercept: 0,
    });
    // scaled a = (12 - 10) / 2 = 1, z = 1 → sigmoid(1)
    const { probability } = predictProba({ a: 12, b: 20 }, cfg);
    expect(probability).toBeCloseTo(1 / (1 + Math.exp(-1)), 10);
  });

  it('substitutes NaN features with 0 and counts them', () => {
    const cfg = makeCfg({ coefficients: [1, 1], intercept: 0 });
    const { probability, nanCount, nanFeatures } = predictProba(
      { a: NaN, b: 1 },
      cfg,
    );
    // scaled a = 0 (NaN→0 after detection), z = 0 + 1 = 1
    expect(nanCount).toBe(1);
    expect(nanFeatures).toEqual(['a']);
    expect(probability).toBeCloseTo(1 / (1 + Math.exp(-1)), 10);
  });

  it('treats missing keys as NaN', () => {
    const cfg = makeCfg();
    const { nanCount } = predictProba({ a: 1 }, cfg);
    expect(nanCount).toBe(1);
  });

  it('clamps sigmoid at z > 50 → probability = 1 (no Infinity overflow)', () => {
    const cfg = makeCfg({ coefficients: [1000, 0], intercept: 0 });
    const { probability } = predictProba({ a: 1, b: 0 }, cfg);
    expect(probability).toBe(1);
    expect(Number.isFinite(probability)).toBe(true);
  });

  it('clamps sigmoid at z < -50 → probability = 0 (no underflow to NaN)', () => {
    const cfg = makeCfg({ coefficients: [-1000, 0], intercept: 0 });
    const { probability } = predictProba({ a: 1, b: 0 }, cfg);
    expect(probability).toBe(0);
    expect(Number.isFinite(probability)).toBe(true);
  });
});

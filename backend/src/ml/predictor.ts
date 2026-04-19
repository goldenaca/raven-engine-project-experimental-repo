import { EngineType } from '../types';
import { getModel } from './model-loader';
import { EngineMLConfig, PredictionResult, TradeDecision } from './types';
import { ML_MAX_RISK_MULTIPLIER, ML_MAX_NAN_FEATURES } from '../constants';

export function predictProba(
  features: Record<string, number>,
  cfg: EngineMLConfig,
): PredictionResult {
  let z = cfg.intercept;
  let nanCount = 0;
  const nanFeatures: string[] = [];

  for (let i = 0; i < cfg.feature_names.length; i++) {
    const name = cfg.feature_names[i];
    const raw = features[name];
    const mean = cfg.scaler_mean[i];
    const scale = cfg.scaler_scale[i];

    let scaled: number;
    if (raw == null || isNaN(raw)) {
      nanCount++;
      nanFeatures.push(name);
      scaled = 0;
    } else {
      scaled = (raw - mean) / scale;
      if (isNaN(scaled)) {
        nanCount++;
        nanFeatures.push(name);
        scaled = 0;
      }
    }
    z += cfg.coefficients[i] * scaled;
  }

  const probability = 1 / (1 + Math.exp(-z));
  return { probability, nanCount, nanFeatures };
}

export function shouldTakeTrade(
  features: Record<string, number>,
  engine: EngineType,
): TradeDecision {
  const cfg = getModel(engine);
  const { probability, nanCount, nanFeatures } = predictProba(features, cfg);

  if (nanCount >= ML_MAX_NAN_FEATURES) {
    return { take: false, probability: NaN, riskMultiplier: 0, nanCount, nanFeatures };
  }

  const take = probability >= cfg.threshold;
  const riskMultiplier = take ? Math.min(probability / cfg.threshold, ML_MAX_RISK_MULTIPLIER) : 0;
  return { take, probability, riskMultiplier, nanCount, nanFeatures };
}

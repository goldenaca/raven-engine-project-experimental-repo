import { EngineType } from '../types';

export interface EngineMLConfig {
  feature_names: string[];
  scaler_mean: number[];
  scaler_scale: number[];
  coefficients: number[];
  intercept: number;
  threshold: number;
}

export interface Model {
  version: string;
  trained_at: string;
  training_candles: number;
  engines: Record<EngineType, EngineMLConfig>;
}

export interface DailyCache {
  d_rsi: number;
  d_adx: number;
  d_bbw: number;
  d_atr_p: number;
  d_trend: number;
}

export interface PredictionResult {
  probability: number;
  nanCount: number;
  nanFeatures: string[];
}

export interface TradeDecision extends PredictionResult {
  take: boolean;
  riskMultiplier: number;
}

import { readFileSync } from 'fs';
import { join } from 'path';
import { EngineType } from '../types';
import { EngineMLConfig, Model } from './types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('ml:loader');

const EXPECTED_FEATURE_COUNT = 29;

function validateEngine(name: string, cfg: EngineMLConfig): void {
  const arrays: [string, number[]][] = [
    ['feature_names', cfg.feature_names as unknown as number[]],
    ['scaler_mean', cfg.scaler_mean],
    ['scaler_scale', cfg.scaler_scale],
    ['coefficients', cfg.coefficients],
  ];
  for (const [key, arr] of arrays) {
    if (!Array.isArray(arr) || arr.length !== EXPECTED_FEATURE_COUNT) {
      throw new Error(`ml:${name}: ${key} must be array of ${EXPECTED_FEATURE_COUNT} elements (got ${arr?.length})`);
    }
  }
  if (typeof cfg.intercept !== 'number' || isNaN(cfg.intercept)) {
    throw new Error(`ml:${name}: invalid intercept`);
  }
  if (typeof cfg.threshold !== 'number' || cfg.threshold <= 0 || cfg.threshold >= 1) {
    throw new Error(`ml:${name}: threshold must be in (0,1), got ${cfg.threshold}`);
  }
  for (const s of cfg.scaler_scale) {
    if (!(s > 0)) {
      throw new Error(`ml:${name}: scaler_scale contains non-positive value (${s})`);
    }
  }
}

function loadModel(): Model {
  const path = join(__dirname, 'model.json');
  const raw = readFileSync(path, 'utf8');
  const parsed = JSON.parse(raw) as Model;

  if (!parsed.engines?.long || !parsed.engines?.short) {
    throw new Error('ml: model.json missing long/short engines');
  }
  validateEngine('long', parsed.engines.long);
  validateEngine('short', parsed.engines.short);

  log.info(
    { version: parsed.version, trained_at: parsed.trained_at, training_candles: parsed.training_candles },
    'ML model loaded',
  );
  return parsed;
}

const MODEL = loadModel();

export function getModel(engine: EngineType): EngineMLConfig {
  return MODEL.engines[engine];
}

export function getModelVersion(): string {
  return MODEL.version;
}

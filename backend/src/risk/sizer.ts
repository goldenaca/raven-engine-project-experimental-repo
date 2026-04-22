import { VOL_SCALE_TIERS, FIXED_RISK_PCT } from '../constants';

export function calculateRisk(
  atr7: number,
  close: number,
  atrAvg30: number,
): { riskPct: number; volRatio: number } {
  if (!Number.isFinite(atr7) || atr7 <= 0) {
    throw new Error(`calculateRisk: invalid atr7=${atr7}`);
  }
  if (!Number.isFinite(close) || close <= 0) {
    throw new Error(`calculateRisk: invalid close=${close}`);
  }
  if (!Number.isFinite(atrAvg30) || atrAvg30 < 0) {
    throw new Error(`calculateRisk: invalid atrAvg30=${atrAvg30}`);
  }

  const atrPct = (atr7 / close) * 100;
  const volRatio = atrAvg30 > 0 ? atrPct / atrAvg30 : 1.0;

  const tier = VOL_SCALE_TIERS.find((t) => volRatio < t.maxRatio);
  const riskPct = tier?.risk ?? FIXED_RISK_PCT;

  return { riskPct, volRatio };
}

// Upper bound on risk % as a safety net. Anything above this is almost
// certainly a bug (vol-scale tops out at 3% + ML multiplier 2× = 6% max).
const MAX_RISK_PCT = 0.1;

export function calculatePositionSize(
  capital: number,
  riskPct: number,
  slDistanceAbs: number,
): number {
  if (!Number.isFinite(capital) || capital <= 0) {
    throw new Error(`calculatePositionSize: invalid capital=${capital}`);
  }
  if (!Number.isFinite(riskPct) || riskPct <= 0 || riskPct > MAX_RISK_PCT) {
    throw new Error(`calculatePositionSize: invalid riskPct=${riskPct} (must be (0, ${MAX_RISK_PCT}])`);
  }
  if (!Number.isFinite(slDistanceAbs) || slDistanceAbs <= 0) {
    throw new Error(`calculatePositionSize: invalid slDistanceAbs=${slDistanceAbs}`);
  }
  return (capital * riskPct) / slDistanceAbs;
}

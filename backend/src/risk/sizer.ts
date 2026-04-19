import { VOL_SCALE_TIERS, FIXED_RISK_PCT } from '../constants';

export function calculateRisk(
  atr7: number,
  close: number,
  atrAvg30: number,
): { riskPct: number; volRatio: number } {
  const atrPct = (atr7 / close) * 100;
  const volRatio = atrAvg30 > 0 ? atrPct / atrAvg30 : 1.0;

  const tier = VOL_SCALE_TIERS.find((t) => volRatio < t.maxRatio);
  const riskPct = tier?.risk ?? FIXED_RISK_PCT;

  return { riskPct, volRatio };
}

export function calculatePositionSize(
  capital: number,
  riskPct: number,
  slDistanceAbs: number,
): number {
  const riskAmount = capital * riskPct;
  return riskAmount / slDistanceAbs;
}

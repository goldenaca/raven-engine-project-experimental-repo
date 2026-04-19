import { getState } from '../db/state';
import { DailyCache } from './types';

function readNumber(raw: string): number {
  if (!raw) return NaN;
  const n = parseFloat(raw);
  return isNaN(n) ? NaN : n;
}

export async function readDailyCache(): Promise<DailyCache> {
  const [rsi, adx, bbw, atrP, trend] = await Promise.all([
    getState('daily_rsi'),
    getState('daily_adx'),
    getState('daily_bbw'),
    getState('daily_atr_p'),
    getState('daily_trend'),
  ]);
  return {
    d_rsi: readNumber(rsi),
    d_adx: readNumber(adx),
    d_bbw: readNumber(bbw),
    d_atr_p: readNumber(atrP),
    d_trend: readNumber(trend),
  };
}

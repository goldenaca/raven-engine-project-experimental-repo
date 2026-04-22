import { OHLCV } from '../types';

/**
 * All indicator functions return arrays of the SAME LENGTH as input,
 * padded with NaN for the warm-up period. This ensures atr[i] always
 * corresponds to candles[i] — no index misalignment (Bug #3 fix).
 */

export function calcEMA(values: number[], period: number): number[] {
  // Matches pandas `Series.ewm(span=period, adjust=False, min_periods=0).mean()`,
  // which is what `ta.trend.EMAIndicator` uses in the Python training pipeline.
  // Seed: y[0] = x[0] (no SMA warmup). Recurrence: y[i] = alpha*x[i] + (1-alpha)*y[i-1]
  // with alpha = 2/(period+1). NaN inputs carry-forward the previous value (matches
  // pandas ewm behavior with `fillna=False`). Changed from prior SMA-seeded impl
  // to fix training↔inference feature drift — see backend/tests/python-parity.test.ts.
  const result: number[] = new Array(values.length).fill(NaN);
  if (values.length === 0) return result;
  const alpha = 2 / (period + 1);
  let prev = NaN;
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (isNaN(x)) {
      result[i] = prev;
      continue;
    }
    prev = isNaN(prev) ? x : alpha * x + (1 - alpha) * prev;
    result[i] = prev;
  }
  return result;
}

export function calcSMA(values: number[], period: number): number[] {
  const result: number[] = new Array(values.length).fill(NaN);
  if (values.length < period) return result;

  // Find first window of `period` consecutive non-NaN values
  let consecutiveValid = 0;
  let windowStart = -1;

  for (let i = 0; i < values.length; i++) {
    if (isNaN(values[i])) {
      consecutiveValid = 0;
    } else {
      consecutiveValid++;
      if (consecutiveValid === period) {
        windowStart = i - period + 1;
        break;
      }
    }
  }

  if (windowStart === -1) return result;

  let sum = 0;
  for (let i = windowStart; i < windowStart + period; i++) {
    sum += values[i];
  }
  const firstResultIdx = windowStart + period - 1;
  result[firstResultIdx] = sum / period;

  for (let i = firstResultIdx + 1; i < values.length; i++) {
    sum += values[i] - values[i - period];
    result[i] = sum / period;
  }

  return result;
}

export interface MACDResult {
  macd: number[];
  signal: number[];
  histogram: number[];
}

export function calcMACD(
  closes: number[],
  fast: number = 12,
  slow: number = 26,
  signalPeriod: number = 9,
): MACDResult {
  const emaFast = calcEMA(closes, fast);
  const emaSlow = calcEMA(closes, slow);

  const macdStart = slow - 1;
  const macdLine = closes.map((_, i) =>
    i < macdStart ? NaN : emaFast[i] - emaSlow[i],
  );

  // Slice valid MACD values to avoid NaN-seed bug in calcEMA
  const validMacd = macdLine.slice(macdStart);
  const signalValid = calcEMA(validMacd, signalPeriod);
  const signalLine: number[] = new Array(closes.length).fill(NaN);
  for (let i = 0; i < signalValid.length; i++) {
    signalLine[macdStart + i] = signalValid[i];
  }

  const histogram = macdLine.map((m, i) =>
    isNaN(m) || isNaN(signalLine[i]) ? NaN : m - signalLine[i],
  );

  return { macd: macdLine, signal: signalLine, histogram };
}

export function calcATR(candles: OHLCV[], period: number): number[] {
  const result: number[] = new Array(candles.length).fill(NaN);
  if (candles.length < period + 1) return result;

  const trueRanges: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    const prevClose = candles[i - 1].close;
    trueRanges.push(
      Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose)),
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += trueRanges[i];
  }
  result[period] = sum / period;

  for (let i = period + 1; i < candles.length; i++) {
    result[i] = (result[i - 1] * (period - 1) + trueRanges[i]) / period;
  }

  return result;
}

export function calcRSI(closes: number[], period: number): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  if (closes.length < period + 1) return result;

  let avgGain = 0;
  let avgLoss = 0;

  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) avgGain += change;
    else avgLoss += Math.abs(change);
  }
  avgGain /= period;
  avgLoss /= period;

  const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + rs);

  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? Math.abs(change) : 0;

    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    const rsI = avgLoss === 0 ? 100 : avgGain / avgLoss;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + rsI);
  }

  return result;
}

export interface ADXResult {
  adx: number[];
  diPlus: number[];
  diMinus: number[];
}

export function calcADX(candles: OHLCV[], period: number): ADXResult {
  const n = candles.length;
  const adx: number[] = new Array(n).fill(NaN);
  const diPlus: number[] = new Array(n).fill(NaN);
  const diMinus: number[] = new Array(n).fill(NaN);
  if (n < 2 * period) return { adx, diPlus, diMinus };

  const plusDM: number[] = new Array(n).fill(0);
  const minusDM: number[] = new Array(n).fill(0);
  const tr: number[] = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const dn = candles[i - 1].low - candles[i].low;
    plusDM[i] = up > dn && up > 0 ? up : 0;
    minusDM[i] = dn > up && dn > 0 ? dn : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
  }

  const atrW: number[] = new Array(n).fill(NaN);
  const plusDMW: number[] = new Array(n).fill(NaN);
  const minusDMW: number[] = new Array(n).fill(NaN);

  let trSum = 0;
  let pSum = 0;
  let mSum = 0;
  for (let i = 1; i <= period; i++) {
    trSum += tr[i];
    pSum += plusDM[i];
    mSum += minusDM[i];
  }
  atrW[period] = trSum;
  plusDMW[period] = pSum;
  minusDMW[period] = mSum;

  for (let i = period + 1; i < n; i++) {
    atrW[i] = atrW[i - 1] - atrW[i - 1] / period + tr[i];
    plusDMW[i] = plusDMW[i - 1] - plusDMW[i - 1] / period + plusDM[i];
    minusDMW[i] = minusDMW[i - 1] - minusDMW[i - 1] / period + minusDM[i];
  }

  const dx: number[] = new Array(n).fill(NaN);
  for (let i = period; i < n; i++) {
    if (atrW[i] > 0) {
      diPlus[i] = (plusDMW[i] / atrW[i]) * 100;
      diMinus[i] = (minusDMW[i] / atrW[i]) * 100;
      const sum = diPlus[i] + diMinus[i];
      dx[i] = sum > 0 ? (Math.abs(diPlus[i] - diMinus[i]) / sum) * 100 : 0;
    }
  }

  const firstAdxIdx = 2 * period - 1;
  if (n > firstAdxIdx) {
    let dxSum = 0;
    for (let i = period; i <= firstAdxIdx; i++) dxSum += dx[i];
    adx[firstAdxIdx] = dxSum / period;
    for (let i = firstAdxIdx + 1; i < n; i++) {
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    }
  }

  return { adx, diPlus, diMinus };
}

export interface BBResult {
  upper: number[];
  middle: number[];
  lower: number[];
  width: number[];
}

export function calcBB(closes: number[], period: number, stdDev: number): BBResult {
  const n = closes.length;
  const middle = calcSMA(closes, period);
  const upper: number[] = new Array(n).fill(NaN);
  const lower: number[] = new Array(n).fill(NaN);
  const width: number[] = new Array(n).fill(NaN);

  for (let i = period - 1; i < n; i++) {
    const mean = middle[i];
    if (isNaN(mean)) continue;
    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sumSq += d * d;
    }
    const sd = Math.sqrt(sumSq / period);
    upper[i] = mean + stdDev * sd;
    lower[i] = mean - stdDev * sd;
    width[i] = mean > 0 ? ((upper[i] - lower[i]) / mean) * 100 : NaN;
  }

  return { upper, middle, lower, width };
}

export interface StochasticResult {
  k: number[];
  d: number[];
}

export function calcStochastic(
  candles: OHLCV[],
  kPeriod: number,
  dPeriod: number,
): StochasticResult {
  const n = candles.length;
  const k: number[] = new Array(n).fill(NaN);

  for (let i = kPeriod - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const range = hi - lo;
    k[i] = range > 0 ? ((candles[i].close - lo) / range) * 100 : 50;
  }

  const d = calcSMA(k, dPeriod);
  return { k, d };
}

export function calcROC(closes: number[], period: number): number[] {
  const result: number[] = new Array(closes.length).fill(NaN);
  for (let i = period; i < closes.length; i++) {
    const prev = closes[i - period];
    if (prev > 0) result[i] = (closes[i] / prev - 1) * 100;
  }
  return result;
}

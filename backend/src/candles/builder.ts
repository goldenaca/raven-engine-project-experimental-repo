import { OHLCV } from '../types';

export function buildFromHourly(candles1h: OHLCV[], hoursPerCandle: number): OHLCV[] {
  const groups = new Map<number, OHLCV[]>();

  for (const candle of candles1h) {
    const date = new Date(candle.timestamp);
    const block = Math.floor(date.getUTCHours() / hoursPerCandle) * hoursPerCandle;
    date.setUTCHours(block, 0, 0, 0);
    const key = date.getTime();

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(candle);
  }

  const result: OHLCV[] = [];

  for (const [timestamp, candles] of groups) {
    if (candles.length < hoursPerCandle) continue;

    candles.sort((a, b) => a.timestamp - b.timestamp);

    result.push({
      timestamp,
      open: candles[0].open,
      high: Math.max(...candles.map((c) => c.high)),
      low: Math.min(...candles.map((c) => c.low)),
      close: candles[candles.length - 1].close,
      volume: candles.reduce((sum, c) => sum + c.volume, 0),
    });
  }

  return result.sort((a, b) => a.timestamp - b.timestamp);
}

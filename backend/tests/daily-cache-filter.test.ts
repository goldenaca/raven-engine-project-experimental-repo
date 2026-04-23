import { describe, it, expect } from 'vitest';

// Silence loop.helpers.ts imports of DB/logger — we only need the pure function.
import { filterClosedDailyCandles } from '../src/engine/loop.helpers';

function mkCandle(ts: number) {
  return { timestamp: ts };
}

const DAY_MS = 24 * 3_600_000;

describe('filterClosedDailyCandles — discards the in-progress (still-forming) daily candle', () => {
  it('keeps all candles when every timestamp is >= 24h old', () => {
    const now = Date.UTC(2026, 3, 21, 12, 0, 0);  // arbitrary point in day
    const candles = [
      mkCandle(now - 5 * DAY_MS),
      mkCandle(now - 2 * DAY_MS),
      mkCandle(now - DAY_MS),  // exactly 24h ago — boundary, closed
    ];
    expect(filterClosedDailyCandles(candles, now)).toHaveLength(3);
  });

  it('drops a candle whose timestamp is < 24h old (current still-forming bar)', () => {
    const now = Date.UTC(2026, 3, 21, 12, 0, 0);
    const candles = [
      mkCandle(now - 5 * DAY_MS),
      mkCandle(now - 2 * DAY_MS),
      mkCandle(now - DAY_MS + 1),  // 1ms short of 24h — still forming
    ];
    const filtered = filterClosedDailyCandles(candles, now);
    expect(filtered).toHaveLength(2);
    expect(filtered.at(-1)?.timestamp).toBe(now - 2 * DAY_MS);
  });

  it('realistic binance response: 40 days + current candle (timestamp = 00:00 UTC of today)', () => {
    const today0Utc = Date.UTC(2026, 3, 21, 0, 0, 0);
    const nowMidDay = today0Utc + 12 * 3_600_000;  // simulate "now" at 12:00 UTC
    const candles = Array.from({ length: 40 }, (_, i) => mkCandle(today0Utc - (39 - i) * DAY_MS));
    // candles[39].timestamp = today0Utc = 12h ago relative to nowMidDay → still forming
    const filtered = filterClosedDailyCandles(candles, nowMidDay);
    expect(filtered).toHaveLength(39);
    expect(filtered.at(-1)?.timestamp).toBe(today0Utc - DAY_MS);  // yesterday's closed daily
  });

  it('returns empty array when all candles are within the last 24h', () => {
    const now = Date.UTC(2026, 3, 21, 12, 0, 0);
    const candles = [
      mkCandle(now - 1 * 3_600_000),
      mkCandle(now - 2 * 3_600_000),
    ];
    expect(filterClosedDailyCandles(candles, now)).toHaveLength(0);
  });

  it('empty input → empty output', () => {
    expect(filterClosedDailyCandles([], Date.now())).toHaveLength(0);
  });
});

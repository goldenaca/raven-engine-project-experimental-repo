import { describe, it, expect } from 'vitest';
import { buildFromHourly } from '../src/candles/builder';
import { OHLCV } from '../src/types';

function makeHourlyCandle(hour: number, day: number = 1): OHLCV {
  const date = new Date(Date.UTC(2024, 0, day, hour, 0, 0));
  return {
    timestamp: date.getTime(),
    open: 100 + hour,
    high: 105 + hour,
    low: 95 + hour,
    close: 102 + hour,
    volume: 1000,
  };
}

describe('buildFromHourly', () => {
  it('builds 4H candles from 1H candles', () => {
    const hourly: OHLCV[] = [];
    for (let h = 0; h < 8; h++) {
      hourly.push(makeHourlyCandle(h));
    }

    const result = buildFromHourly(hourly, 4);
    expect(result.length).toBe(2);
  });

  it('builds 2H candles from 1H candles', () => {
    const hourly: OHLCV[] = [];
    for (let h = 0; h < 6; h++) {
      hourly.push(makeHourlyCandle(h));
    }

    const result = buildFromHourly(hourly, 2);
    expect(result.length).toBe(3);
  });

  it('skips incomplete groups', () => {
    const hourly: OHLCV[] = [];
    for (let h = 0; h < 5; h++) {
      hourly.push(makeHourlyCandle(h));
    }

    const result = buildFromHourly(hourly, 4);
    expect(result.length).toBe(1);
  });

  it('sets correct OHLCV values', () => {
    const hourly: OHLCV[] = [
      { timestamp: Date.UTC(2024, 0, 1, 0), open: 100, high: 110, low: 90, close: 105, volume: 500 },
      { timestamp: Date.UTC(2024, 0, 1, 1), open: 105, high: 115, low: 95, close: 108, volume: 600 },
    ];

    const result = buildFromHourly(hourly, 2);
    expect(result.length).toBe(1);
    expect(result[0].open).toBe(100);
    expect(result[0].high).toBe(115);
    expect(result[0].low).toBe(90);
    expect(result[0].close).toBe(108);
    expect(result[0].volume).toBe(1100);
  });

  it('returns sorted by timestamp', () => {
    const hourly: OHLCV[] = [];
    for (let h = 7; h >= 0; h--) {
      hourly.push(makeHourlyCandle(h));
    }

    const result = buildFromHourly(hourly, 4);
    for (let i = 1; i < result.length; i++) {
      expect(result[i].timestamp).toBeGreaterThan(result[i - 1].timestamp);
    }
  });
});

import { getExchange, withRetry } from '../exchange/client';
import { SYMBOL } from '../constants';
import { OHLCV } from '../types';
import { OHLCV as CcxtOHLCV } from 'ccxt';
import { buildFromHourly } from './builder';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('candles:fetcher');

function mapCcxtCandles(raw: CcxtOHLCV[]): OHLCV[] {
  return raw.map((c) => ({
    timestamp: c[0] as number,
    open: c[1] as number,
    high: c[2] as number,
    low: c[3] as number,
    close: c[4] as number,
    volume: c[5] as number,
  }));
}

export async function fetchHourlyCandles(count: number): Promise<OHLCV[]> {
  const exchange = getExchange();

  const raw = await withRetry(
    () => exchange.fetchOHLCV(SYMBOL, '1h', undefined, count),
    'fetchHourlyCandles',
  );

  log.debug({ count, fetched: raw.length }, 'Fetched hourly candles');
  return mapCcxtCandles(raw);
}

export async function fetchDailyCandles(count: number): Promise<OHLCV[]> {
  const exchange = getExchange();

  const raw = await withRetry(
    () => exchange.fetchOHLCV(SYMBOL, '1d', undefined, count),
    'fetchDailyCandles',
  );

  log.debug({ count, fetched: raw.length }, 'Fetched daily candles');
  return mapCcxtCandles(raw);
}

export async function fetchAndBuildCandles(
  hoursPerCandle: number,
  desiredCount: number,
): Promise<OHLCV[]> {
  const hourlyNeeded = hoursPerCandle * desiredCount;
  const hourlyCandles = await fetchHourlyCandles(hourlyNeeded);
  const built = buildFromHourly(hourlyCandles, hoursPerCandle);

  log.debug(
    { hoursPerCandle, desired: desiredCount, built: built.length },
    'Built candles from hourly',
  );

  return built;
}

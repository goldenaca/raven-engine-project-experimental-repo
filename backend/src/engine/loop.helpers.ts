import { getState, setState } from '../db/state';
import { getOpenTrade, getPendingTrade } from '../db/trades';
import { logEvent } from '../db/events';
import { fetchDailyCandles } from '../candles/fetcher';
import { calcRSI, calcADX, calcBB, calcATR, calcEMA } from '../indicators/calculator';
import { handlePendingLimit } from './pending-limit';
import { checkPosition } from './position-manager';
import { LongEngine } from './long-engine';
import { ShortEngine } from './short-engine';
import { canTrade } from '../risk/guard';
import { createChildLogger } from '../utils/logger';
import {
  CANDLE_CLOSE_WINDOW_MINUTES,
  LONG_CANDLE_HOURS,
  SHORT_CANDLE_HOURS,
  DAILY_CANDLES_AMOUNT,
  DAILY_RSI_PERIOD,
  DAILY_ADX_PERIOD,
  DAILY_BB_PERIOD,
  DAILY_BB_STDDEV,
  DAILY_ATR_PERIOD,
  DAILY_EMA_PERIOD,
} from '../constants';

const log = createChildLogger('engine:loop.helpers');

export async function handlePendingLimitOrders(): Promise<void> {
  const pendingLongId = await getState('pending_limit_long_id');
  const pendingShortId = await getState('pending_limit_short_id');

  if (pendingLongId) {
    log.info({ orderId: pendingLongId }, 'LONG has pending limit order, checking fill');
    await handlePendingLimit(pendingLongId, 'long');
  }

  if (pendingShortId) {
    log.info({ orderId: pendingShortId }, 'SHORT has pending limit order, checking fill');
    await handlePendingLimit(pendingShortId, 'short');
  }
}

export async function manageOpenPositions(): Promise<void> {
  const longTrade = await getOpenTrade('long');
  const shortTrade = await getOpenTrade('short');

  // Per-position try-catch: a failure in LONG verification must NOT prevent
  // SHORT verification. Otherwise a single network blip on one side leaves
  // the other position unmonitored for a full 5-minute cycle.
  if (longTrade) {
    log.info({ tradeId: longTrade.id, entry: longTrade.entry_price }, 'Managing open LONG position');
    try {
      await checkPosition(longTrade);
    } catch (e) {
      const err = e as Error;
      log.error({ tradeId: longTrade.id, error: err.message, stack: err.stack }, 'CRITICAL: LONG checkPosition failed');
      await logEvent('position_check_failed', 'long_4h', { tradeId: longTrade.id, error: err.message }).catch(() => {});
    }
  }

  if (shortTrade) {
    log.info({ tradeId: shortTrade.id, entry: shortTrade.entry_price }, 'Managing open SHORT position');
    try {
      await checkPosition(shortTrade);
    } catch (e) {
      const err = e as Error;
      log.error({ tradeId: shortTrade.id, error: err.message, stack: err.stack }, 'CRITICAL: SHORT checkPosition failed');
      await logEvent('position_check_failed', 'short_2h', { tradeId: shortTrade.id, error: err.message }).catch(() => {});
    }
  }
}

/**
 * Discard the in-progress daily candle. Binance returns the current
 * still-forming daily bar as the last entry in /klines; using it would drift
 * from the Python trainer which only uses closed bars. A daily candle closes
 * at 00:00 UTC, so any candle whose timestamp is within the last 24h is
 * still forming. Exported for testing (see tests/daily-cache-filter.test.ts).
 */
export function filterClosedDailyCandles<T extends { timestamp: number }>(
  candles: readonly T[],
  nowMs: number = Date.now(),
): T[] {
  const DAY_MS = 24 * 3_600_000;
  return candles.filter((c) => nowMs - c.timestamp >= DAY_MS);
}

export async function updateDailyIndicatorsIfNeeded(): Promise<void> {
  const now = new Date();
  const isDailyWindow = now.getUTCHours() === 0 && now.getUTCMinutes() < CANDLE_CLOSE_WINDOW_MINUTES;

  // Seed the cache on first boot: if daily_rsi is missing/empty, run the update
  // regardless of the time window so the engines don't have to wait until the
  // next 00:05 UTC to become active.
  const cachedRsi = await getState('daily_rsi');
  const cacheEmpty = !cachedRsi || cachedRsi === '' || isNaN(parseFloat(cachedRsi));

  if (!isDailyWindow && !cacheEmpty) return;

  if (cacheEmpty && !isDailyWindow) {
    log.warn('Daily indicator cache is empty — seeding now (off-window) to unblock engines');
  } else {
    log.info('Updating daily indicators (00:05 UTC window)');
  }

  const rawDailyCandles = await fetchDailyCandles(DAILY_CANDLES_AMOUNT);

  // Discard the in-progress daily candle (audit H3) — see filterClosedDailyCandles.
  const dailyCandles = filterClosedDailyCandles(rawDailyCandles);
  const minRequired = DAILY_ADX_PERIOD + 5;
  if (dailyCandles.length < minRequired) {
    log.error(
      { total: rawDailyCandles.length, closed: dailyCandles.length, minRequired },
      'Not enough closed daily candles to compute indicators',
    );
    return;
  }

  const closes = dailyCandles.map((c) => c.close);
  const lastIdx = closes.length - 1;
  const lastClose = closes[lastIdx];

  const rsi = calcRSI(closes, DAILY_RSI_PERIOD);
  const { adx } = calcADX(dailyCandles, DAILY_ADX_PERIOD);
  const { width } = calcBB(closes, DAILY_BB_PERIOD, DAILY_BB_STDDEV);
  const atr14 = calcATR(dailyCandles, DAILY_ATR_PERIOD);
  const ema21 = calcEMA(closes, DAILY_EMA_PERIOD);

  const latestRsi = rsi[lastIdx];
  const latestAdx = adx[lastIdx];
  const latestBbw = width[lastIdx];
  const latestAtr = atr14[lastIdx];
  const latestEma = ema21[lastIdx];

  if (isNaN(latestRsi)) {
    log.warn({ candleCount: dailyCandles.length }, 'Daily RSI is NaN, not updating');
    return;
  }

  const atrPct = !isNaN(latestAtr) && lastClose > 0 ? (latestAtr / lastClose) * 100 : NaN;
  const trendPct = !isNaN(latestEma) && latestEma > 0 ? ((lastClose - latestEma) / latestEma) * 100 : NaN;

  await setState('daily_rsi', String(latestRsi));
  if (!isNaN(latestAdx)) await setState('daily_adx', String(latestAdx));
  if (!isNaN(latestBbw)) await setState('daily_bbw', String(latestBbw));
  if (!isNaN(atrPct)) await setState('daily_atr_p', String(atrPct));
  if (!isNaN(trendPct)) await setState('daily_trend', String(trendPct));

  await logEvent('daily_indicators_updated', null, {
    rsi: latestRsi,
    adx: latestAdx,
    bbw: latestBbw,
    atr_p: atrPct,
    trend: trendPct,
  });

  log.info(
    { rsi: latestRsi, adx: latestAdx, bbw: latestBbw, atr_p: atrPct, trend: trendPct },
    'Daily indicators updated',
  );
}

export async function evaluateLongEntry(): Promise<void> {
  const now = new Date();
  const utcHour = now.getUTCHours();
  const utcMinute = now.getUTCMinutes();
  const isCandleClose = utcHour % LONG_CANDLE_HOURS === 0 && utcMinute < CANDLE_CLOSE_WINDOW_MINUTES;

  if (!isCandleClose) {
    log.info({ utcHour, nextCandleClose: Math.ceil(utcHour / LONG_CANDLE_HOURS) * LONG_CANDLE_HOURS }, 'LONG: not a 4H candle close, skipping');
    return;
  }

  log.info({ utcHour }, 'LONG: 4H candle close detected, evaluating entry');
  await logEvent('candle_close_4h', 'long_4h', { utcHour });

  const hasPendingLimit = await getState('pending_limit_long_id');
  if (hasPendingLimit) {
    log.info('LONG: skipped — pending limit order exists');
    await logEvent('long_skipped', 'long_4h', { reason: 'pending_limit_order' });
    return;
  }

  const hasOpen = await getOpenTrade('long');
  if (hasOpen) {
    log.info({ tradeId: hasOpen.id }, 'LONG: skipped — position already open');
    await logEvent('long_skipped', 'long_4h', { reason: 'position_open', tradeId: hasOpen.id });
    return;
  }

  const hasPendingTrade = await getPendingTrade('long');
  if (hasPendingTrade) {
    log.info({ tradeId: hasPendingTrade.id }, 'LONG: skipped — trade pending fill');
    await logEvent('long_skipped', 'long_4h', { reason: 'trade_pending_fill', tradeId: hasPendingTrade.id });
    return;
  }

  const canTradeNow = await canTrade('long');
  if (!canTradeNow) {
    log.info('LONG: skipped — in cooldown or paused');
    await logEvent('long_skipped', 'long_4h', { reason: 'cooldown_or_paused' });
    return;
  }

  log.info('LONG: all checks passed, running engine');
  try {
    await LongEngine.run();
  } catch (error) {
    const err = error as Error;
    log.error({ error: err.message, stack: err.stack }, 'LONG engine threw an error');
    await logEvent('long_engine_error', 'long_4h', {
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 5).join('\n'),
    });
  }
}

export async function evaluateShortEntry(): Promise<void> {
  const now = new Date();
  const utcHour = now.getUTCHours();
  const utcMinute = now.getUTCMinutes();
  const isCandleClose = utcHour % SHORT_CANDLE_HOURS === 0 && utcMinute < CANDLE_CLOSE_WINDOW_MINUTES;

  if (!isCandleClose) {
    log.info({ utcHour, nextCandleClose: utcHour % 2 === 0 ? utcHour + 2 : utcHour + 1 }, 'SHORT: not a 2H candle close, skipping');
    return;
  }

  log.info({ utcHour }, 'SHORT: 2H candle close detected, evaluating entry');
  await logEvent('candle_close_2h', 'short_2h', { utcHour });

  const hasPendingLimit = await getState('pending_limit_short_id');
  if (hasPendingLimit) {
    log.info('SHORT: skipped — pending limit order exists');
    await logEvent('short_skipped', 'short_2h', { reason: 'pending_limit_order' });
    return;
  }

  const hasOpen = await getOpenTrade('short');
  if (hasOpen) {
    log.info({ tradeId: hasOpen.id }, 'SHORT: skipped — position already open');
    await logEvent('short_skipped', 'short_2h', { reason: 'position_open', tradeId: hasOpen.id });
    return;
  }

  const hasPendingTrade = await getPendingTrade('short');
  if (hasPendingTrade) {
    log.info({ tradeId: hasPendingTrade.id }, 'SHORT: skipped — trade pending fill');
    await logEvent('short_skipped', 'short_2h', { reason: 'trade_pending_fill', tradeId: hasPendingTrade.id });
    return;
  }

  const canTradeNow = await canTrade('short');
  if (!canTradeNow) {
    log.info('SHORT: skipped — in cooldown or paused');
    await logEvent('short_skipped', 'short_2h', { reason: 'cooldown_or_paused' });
    return;
  }

  log.info('SHORT: all checks passed, running engine');
  try {
    await ShortEngine.run();
  } catch (error) {
    const err = error as Error;
    log.error({ error: err.message, stack: err.stack }, 'SHORT engine threw an error');
    await logEvent('short_engine_error', 'short_2h', {
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 5).join('\n'),
    });
  }
}

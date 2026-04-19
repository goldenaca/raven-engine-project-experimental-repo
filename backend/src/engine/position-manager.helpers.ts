import { getExchange } from '../exchange/client';
import { closeMarket } from '../exchange/orders.helpers';
import { getState, setState } from '../db/state';
import { closeTrade } from '../db/trades';
import { logEvent } from '../db/events';
import { setConsumed } from './anti-repeat';
import { notify } from '../notifications/telegram';
import { Trade, EngineType } from '../types';
import { nowISO } from '../utils/time';
import { createChildLogger } from '../utils/logger';
import {
  SYMBOL,
  LONG_COOLDOWN_CANDLE_HOURS,
  SHORT_COOLDOWN_CANDLE_HOURS,
  COOLDOWN_POST_LOSS_HOURS,
  MAX_CONSECUTIVE_LOSSES,
  PAUSE_HOURS,
} from '../constants';

const log = createChildLogger('engine:position-manager.helpers');

export function calcPnl(side: EngineType, entryPrice: number, exitPrice: number): number {
  return side === 'long'
    ? (exitPrice - entryPrice) / entryPrice
    : (entryPrice - exitPrice) / entryPrice;
}

export async function detectAndCloseFromExchangeFill(trade: Trade): Promise<void> {
  const exchange = getExchange();

  // Fetch more fills than before so the exit can be found even if several
  // unrelated fills happened in between.
  const fills = await exchange.fetchMyTrades(SYMBOL, undefined, 100);
  const entryTs = new Date(trade.entry_time).getTime();
  // Exit fills are the OPPOSITE side from entry: long closes with 'sell', short with 'buy'.
  const exitSide = trade.side === 'long' ? 'sell' : 'buy';
  // Pick the latest fill after entry on the opposite side — this is the real
  // SL/TP close fill, not the entry fill (which could also satisfy timestamp > entryTs
  // due to a race between insertTrade's entry_time and the actual exchange fill time).
  const exitFill = fills
    .filter((f) => (f.timestamp ?? 0) > entryTs && f.side === exitSide)
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0];

  if (exitFill) {
    const pnl = calcPnl(trade.side, trade.entry_price, exitFill.price);
    // Classify using the trade's SL/TP prices (stored), not PnL sign which is
    // fragile around breakeven and fees. Closer of (SL, TP) to fill price wins.
    const slDist = Math.abs(exitFill.price - trade.sl_price);
    const tpDist = Math.abs(exitFill.price - trade.tp_price);
    const reason = tpDist < slDist ? 'tp' : 'sl';
    const exitType = reason === 'tp' ? 'limit_tp' : 'stop_market_sl';

    await closeTrade(trade.id, exitFill.price, reason, pnl, exitType, exitFill.fee?.cost ?? 0);
    await logEvent('exit_detected', trade.engine, { tradeId: trade.id, reason, pnl, exitPrice: exitFill.price });
    await handlePostClose(trade.side, reason, pnl);

    log.info({ tradeId: trade.id, reason, pnl, exitPrice: exitFill.price }, 'Exit detected from exchange fill');
    return;
  }

  // No exit fill in recent history. Two possible scenarios — check which one
  // we're in by inspecting the actual exchange position state.
  const positions = await exchange.fetchPositions([SYMBOL]);
  const stillOpen = positions.find(
    (p) => p.side === trade.side && parseFloat(p.contracts as unknown as string) > 0,
  );

  if (stillOpen) {
    // Scenario A: both SL/TP orders gone but position is still open on exchange.
    // Unknown cause (manual cancel, demo-env quirk). Force-close at market and
    // record it as an emergency cleanup rather than looping forever.
    log.error(
      { tradeId: trade.id, exchangeSize: stillOpen.contracts },
      'Both protection orders missing but position still open — force closing via market',
    );
    const { exitPrice, fee } = await closeMarket(trade.side);
    const pnl = calcPnl(trade.side, trade.entry_price, exitPrice);
    await closeTrade(trade.id, exitPrice, 'orphan_forceclose', pnl, 'market_orphan_forceclose', fee);
    await logEvent('orphan_forceclose', trade.engine, { tradeId: trade.id, pnl, exitPrice });
    await handlePostClose(trade.side, 'orphan_forceclose', pnl);
    return;
  }

  // Scenario B: no exit fill AND no open position — true phantom (position was
  // closed but the fill is older than the fetched window). Reconcile the DB at
  // current mark price so the bot doesn't block future entries indefinitely.
  const ticker = await exchange.fetchTicker(SYMBOL);
  const markPrice = ticker.last ?? trade.entry_price;
  const pnl = calcPnl(trade.side, trade.entry_price, markPrice);
  await closeTrade(trade.id, markPrice, 'orphan_cleanup', pnl, 'auto_cleanup', 0);
  await logEvent('orphan_cleanup', trade.engine, {
    tradeId: trade.id,
    markPrice,
    pnl,
    fillsReturned: fills.length,
    exitSideExpected: exitSide,
  });
  await handlePostClose(trade.side, 'orphan_cleanup', pnl);
  log.warn(
    { tradeId: trade.id, markPrice, pnl },
    'Orphan trade reconciled at mark price (no exit fill found + no open position)',
  );
}

export async function handlePostClose(
  side: EngineType,
  reason: string,
  pnl: number,
): Promise<void> {
  await setConsumed(side, false);
  await setState('last_trade_closed_at', nowISO());

  const baseCooldownHours = side === 'long'
    ? LONG_COOLDOWN_CANDLE_HOURS
    : SHORT_COOLDOWN_CANDLE_HOURS;

  let cooldownHours = baseCooldownHours;

  const cooldownKey = side === 'long' ? 'cooldown_until_long' : 'cooldown_until_short';
  const lossKey = side === 'long' ? 'consecutive_losses_long' : 'consecutive_losses_short';

  if (reason === 'sl' || pnl < 0) {
    const losses = parseInt(await getState(lossKey) || '0', 10) + 1;
    await setState(lossKey, String(losses));

    if (losses >= MAX_CONSECUTIVE_LOSSES) {
      const pauseUntil = new Date(Date.now() + PAUSE_HOURS * 3_600_000).toISOString();
      await setState('bot_paused_until', pauseUntil);
      await setState(lossKey, '0');
      await notify(`Paused ${PAUSE_HOURS}H (${losses} consecutive ${side} losses)`);
      log.warn({ side, losses }, 'Bot paused due to consecutive losses');
    } else {
      cooldownHours = Math.max(baseCooldownHours, COOLDOWN_POST_LOSS_HOURS);
    }
  } else {
    await setState(lossKey, '0');
  }

  const cooldownUntil = new Date(Date.now() + cooldownHours * 3_600_000).toISOString();
  await setState(cooldownKey, cooldownUntil);

  const label = reason === 'tp' ? 'TP' : reason === 'sl' ? 'SL' : 'TIMEOUT';
  await notify(`${label} ${side.toUpperCase()} | PnL: ${(pnl * 100).toFixed(2)}%`);

  await logEvent('trade_closed', null, { side, reason, pnl, cooldownUntil });

  log.info({ side, reason, pnl, cooldownHours }, 'Post-close handled');
}

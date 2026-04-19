import { checkLimitFill, convertToMarket, fetchOrderAge, fetchOrderAmount } from '../exchange/orders.helpers';
import { placeProtectionOrders } from '../exchange/orders';
import { getPendingTrade, updateTrade } from '../db/trades';
import { setState } from '../db/state';
import { logEvent } from '../db/events';
import { EngineType } from '../types';
import { createChildLogger } from '../utils/logger';
import {
  LIMIT_WAIT_MS,
  SLIPPAGE_BPS_MULTIPLIER,
  LONG_SL_ATR_MULT,
  LONG_TP_ATR_MULT,
  SHORT_SL_PCT,
  SHORT_TP_PCT,
} from '../constants';

const log = createChildLogger('engine:pending-limit');

function calcSlippage(fillPrice: number, intendedPrice: number): number {
  return Math.abs(fillPrice - intendedPrice) / intendedPrice * SLIPPAGE_BPS_MULTIPLIER;
}

function recalcSlTp(engine: EngineType, fillPrice: number, atrValue: number | null): { sl: number; tp: number } {
  if (engine === 'long') {
    return {
      sl: fillPrice - atrValue! * LONG_SL_ATR_MULT,
      tp: fillPrice + atrValue! * LONG_TP_ATR_MULT,
    };
  }
  return {
    sl: fillPrice * (1 + SHORT_SL_PCT),
    tp: fillPrice * (1 - SHORT_TP_PCT),
  };
}

export async function handlePendingLimit(orderId: string, engine: EngineType): Promise<void> {
  const stateKey = engine === 'long' ? 'pending_limit_long_id' : 'pending_limit_short_id';
  const orderSide = engine === 'long' ? 'buy' : 'sell';

  const { filled, avgPrice, fee } = await checkLimitFill(orderId);

  if (filled) {
    await processLimitFill(engine, avgPrice!, fee, stateKey);
    return;
  }

  const ageMs = await fetchOrderAge(orderId);

  if (ageMs > LIMIT_WAIT_MS) {
    const amount = await fetchOrderAmount(orderId);
    await processMarketFallback(engine, orderId, orderSide, amount, stateKey, ageMs);
  }
}

async function processLimitFill(
  engine: EngineType,
  avgPrice: number,
  fee: number,
  stateKey: 'pending_limit_long_id' | 'pending_limit_short_id',
): Promise<void> {
  const trade = await getPendingTrade(engine);
  if (!trade) {
    log.error({ engine }, 'Limit filled but no pending trade found');
    await setState(stateKey, '');
    return;
  }

  // Idempotency: if trade already has protection orders, it was processed before a crash
  if (trade.sl_order_id && trade.tp_order_id) {
    log.info({ engine, tradeId: trade.id }, 'Trade already has protection orders, clearing pending state');
    await updateTrade(trade.id, { status: 'open' });
    await setState(stateKey, '');
    return;
  }

  const slippage = calcSlippage(avgPrice, trade.entry_price);
  const { sl, tp } = recalcSlTp(engine, avgPrice, trade.atr_value);

  await updateTrade(trade.id, {
    entry_price: avgPrice,
    entry_type: 'limit',
    fee_entry: fee,
    slippage_bps: slippage,
    sl_price: sl,
    tp_price: tp,
  });

  const { slOrderId, tpOrderId } = await placeProtectionOrders(
    engine,
    trade.position_size,
    sl,
    tp,
  );

  await updateTrade(trade.id, {
    sl_order_id: slOrderId,
    tp_order_id: tpOrderId,
    status: 'open',
  });
  await setState(stateKey, '');

  await logEvent('limit_filled', trade.engine, { avgPrice, fee, slippage });
  log.info({ engine, avgPrice, slippage }, 'Limit order filled');
}

async function processMarketFallback(
  engine: EngineType,
  orderId: string,
  orderSide: 'buy' | 'sell',
  amount: number,
  stateKey: 'pending_limit_long_id' | 'pending_limit_short_id',
  ageMs: number,
): Promise<void> {
  const { avgPrice, fee } = await convertToMarket(orderId, orderSide, amount, engine);

  const trade = await getPendingTrade(engine);
  if (!trade) {
    log.error({ engine }, 'Market fallback but no pending trade found');
    await setState(stateKey, '');
    return;
  }

  // Idempotency: if trade already has protection orders, it was processed before a crash
  if (trade.sl_order_id && trade.tp_order_id) {
    log.info({ engine, tradeId: trade.id }, 'Trade already has protection orders, clearing pending state');
    await updateTrade(trade.id, { status: 'open' });
    await setState(stateKey, '');
    return;
  }

  const slippage = calcSlippage(avgPrice, trade.entry_price);
  const { sl, tp } = recalcSlTp(engine, avgPrice, trade.atr_value);

  await updateTrade(trade.id, {
    entry_price: avgPrice,
    entry_type: 'market',
    fee_entry: fee,
    slippage_bps: slippage,
    sl_price: sl,
    tp_price: tp,
  });

  const { slOrderId, tpOrderId } = await placeProtectionOrders(
    engine,
    trade.position_size,
    sl,
    tp,
  );

  await updateTrade(trade.id, {
    sl_order_id: slOrderId,
    tp_order_id: tpOrderId,
    status: 'open',
  });
  await setState(stateKey, '');

  await logEvent('limit_to_market', trade.engine, { orderId, ageMs, avgPrice, slippage });
  log.warn({ engine, avgPrice, slippage, ageMs }, 'Limit converted to market');
}

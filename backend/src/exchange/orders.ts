import { getExchange, withRetry } from './client';
import { setState } from '../db/state';
import { SYMBOL } from '../constants';
import { EngineType } from '../types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('exchange:orders');

export async function placeLimitEntry(
  side: 'buy' | 'sell',
  size: number,
  price: number,
  engine: EngineType,
): Promise<{ orderId: string }> {
  const exchange = getExchange();

  const positionSide = engine === 'long' ? 'LONG' : 'SHORT';

  const order = await withRetry(
    () => exchange.createLimitOrder(SYMBOL, side, size, price, { positionSide }),
    `placeLimitEntry:${engine}`,
  );

  const stateKey = engine === 'long' ? 'pending_limit_long_id' : 'pending_limit_short_id';
  await setState(stateKey, order.id);

  log.info({ engine, side, size, price, orderId: order.id }, 'Limit entry placed');
  return { orderId: order.id };
}

export async function placeProtectionOrders(
  side: EngineType,
  size: number,
  slPrice: number,
  tpPrice: number,
): Promise<{ slOrderId: string; tpOrderId: string }> {
  const exchange = getExchange();
  const closeSide = side === 'long' ? 'sell' : 'buy';
  const positionSide = side === 'long' ? 'LONG' : 'SHORT';

  // stop: true tells CCXT to route through Binance's new algo endpoint
  // (POST /fapi/v1/algoOrder). Since 2025-12-09 Binance blocks STOP_MARKET on
  // the old /fapi/v1/order endpoint; orders "succeed" but become ghosted.
  const slOrder = await withRetry(
    () =>
      exchange.createOrder(SYMBOL, 'STOP_MARKET', closeSide, size, undefined, {
        stopPrice: slPrice,
        triggerPrice: slPrice,
        positionSide,
        stop: true,
      }),
    `placeSL:${side}`,
  );

  const tpOrder = await withRetry(
    () =>
      exchange.createLimitOrder(SYMBOL, closeSide, size, tpPrice, {
        positionSide,
      }),
    `placeTP:${side}`,
  );

  log.info(
    { side, slPrice, tpPrice, slOrderId: slOrder.id, tpOrderId: tpOrder.id },
    'Protection orders placed',
  );

  return { slOrderId: slOrder.id, tpOrderId: tpOrder.id };
}

export async function placeSLOrder(
  side: EngineType,
  size: number,
  slPrice: number,
): Promise<{ slOrderId: string }> {
  const exchange = getExchange();
  const closeSide = side === 'long' ? 'sell' : 'buy';
  const positionSide = side === 'long' ? 'LONG' : 'SHORT';

  const slOrder = await withRetry(
    () =>
      exchange.createOrder(SYMBOL, 'STOP_MARKET', closeSide, size, undefined, {
        stopPrice: slPrice,
        triggerPrice: slPrice,
        positionSide,
        stop: true,
      }),
    `replaceSL:${side}`,
  );

  log.warn({ side, slPrice, slOrderId: slOrder.id }, 'SL order re-placed');
  return { slOrderId: slOrder.id };
}

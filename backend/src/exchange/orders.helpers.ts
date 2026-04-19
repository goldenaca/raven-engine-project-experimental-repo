import { getExchange, withRetry } from './client';
import { SYMBOL } from '../constants';
import { EngineType } from '../types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('exchange:orders.helpers');

export async function checkLimitFill(orderId: string): Promise<{
  filled: boolean;
  avgPrice: number | null;
  fee: number;
}> {
  const exchange = getExchange();

  const order = await withRetry(
    () => exchange.fetchOrder(orderId, SYMBOL),
    'checkLimitFill',
  );

  if (order.status === 'closed') {
    return {
      filled: true,
      avgPrice: order.average ?? null,
      fee: order.fee?.cost ?? 0,
    };
  }

  return { filled: false, avgPrice: null, fee: 0 };
}

export async function convertToMarket(
  orderId: string,
  side: 'buy' | 'sell',
  size: number,
  engine: EngineType,
): Promise<{ avgPrice: number; fee: number }> {
  const exchange = getExchange();
  const positionSide = engine === 'long' ? 'LONG' : 'SHORT';

  await withRetry(
    () => exchange.cancelOrder(orderId, SYMBOL),
    'cancelLimitForMarket',
  );

  const order = await withRetry(
    () => exchange.createMarketOrder(SYMBOL, side, size, undefined, { positionSide }),
    'convertToMarket',
  );

  log.info({ side, size, avgPrice: order.average }, 'Converted limit to market');
  return { avgPrice: order.average!, fee: order.fee?.cost ?? 0 };
}

export async function cancelTradeOrders(
  slOrderId: string | null,
  tpOrderId: string | null,
): Promise<void> {
  const exchange = getExchange();
  let cancelled = 0;

  if (slOrderId) {
    try {
      // SL is an algo order — requires stop:true param for the new Binance endpoint
      await exchange.cancelOrder(slOrderId, SYMBOL, { stop: true });
      cancelled++;
    } catch (error) {
      log.warn({ orderId: slOrderId, error: (error as Error).message }, 'Failed to cancel SL');
    }
  }

  if (tpOrderId) {
    try {
      await exchange.cancelOrder(tpOrderId, SYMBOL);
      cancelled++;
    } catch (error) {
      log.warn({ orderId: tpOrderId, error: (error as Error).message }, 'Failed to cancel TP');
    }
  }

  log.info({ cancelled }, 'Trade orders cancelled');
}

export async function closeMarket(side: EngineType): Promise<{ exitPrice: number; fee: number }> {
  const exchange = getExchange();
  const closeSide = side === 'long' ? 'sell' : 'buy';
  const positionSide = side === 'long' ? 'LONG' : 'SHORT';

  const positions = await withRetry(
    () => exchange.fetchPositions([SYMBOL]),
    'fetchPositionsForClose',
  );

  // Do NOT filter by p.symbol: CCXT returns the unified futures format
  // (e.g. 'BTC/USDT:USDT') which differs from our SYMBOL constant
  // ('BTC/USDT'). The fetchPositions call is already scoped to [SYMBOL],
  // so filtering again by side + non-zero contracts is sufficient.
  const position = positions.find(
    (p) => p.side === side && parseFloat(p.contracts as unknown as string) > 0,
  );

  const size = position ? Math.abs(parseFloat(position.contracts as unknown as string)) : 0;

  if (size === 0) {
    log.warn({ side }, 'No position found to close');
    throw new Error(`No open ${side} position to close`);
  }

  const order = await withRetry(
    () => exchange.createMarketOrder(SYMBOL, closeSide, size, undefined, { positionSide }),
    `closeMarket:${side}`,
  );

  const fee = order.fee?.cost ?? 0;
  log.info({ side, exitPrice: order.average, size, fee }, 'Position closed by market');
  return { exitPrice: order.average!, fee };
}

/**
 * Check if an order is still active.
 * Pass isStop=true for STOP_MARKET/algo orders — CCXT will route the fetch
 * through Binance's new /fapi/v1/algoOrder endpoint (required since 2025-12-09).
 */
export async function isOrderActive(
  orderId: string | null,
  isStop: boolean = false,
): Promise<boolean> {
  if (!orderId) return false;

  const exchange = getExchange();
  const params = isStop ? { stop: true } : {};

  try {
    const order = await exchange.fetchOrder(orderId, SYMBOL, params);
    return order.status === 'open';
  } catch (error) {
    log.warn({ orderId, isStop, error: (error as Error).message }, 'Order not found (likely filled or cancelled)');
    return false;
  }
}

export async function fetchOrderAge(orderId: string): Promise<number> {
  const exchange = getExchange();
  const order = await withRetry(
    () => exchange.fetchOrder(orderId, SYMBOL),
    'fetchOrderAge',
  );
  return Date.now() - new Date(order.datetime).getTime();
}

export async function fetchOrderAmount(orderId: string): Promise<number> {
  const exchange = getExchange();
  const order = await withRetry(
    () => exchange.fetchOrder(orderId, SYMBOL),
    'fetchOrderAmount',
  );
  return order.amount;
}

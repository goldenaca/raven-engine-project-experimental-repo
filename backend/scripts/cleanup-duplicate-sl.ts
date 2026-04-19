/**
 * Robust cleanup for Binance Futures Demo after the 2025-12-09 algo order
 * migration. Cancels regular AND algo (STOP_MARKET) orders, then re-places
 * fresh SL + TP for each open trade.
 *
 * Regular orders: fetched via fetchOpenOrders, cancelled via cancelOrder.
 * Algo orders: fetched via fetchOpenOrders({ stop: true }), cancelled via
 * cancelOrder(id, symbol, { stop: true }).
 *
 * Run with: npx tsx scripts/cleanup-duplicate-sl.ts
 *
 * IMPORTANT: Stop the bot first so the 5-min loop doesn't race.
 */

import { getExchange } from '../src/exchange/client';
import { supabase } from '../src/config/supabase';
import { placeProtectionOrders } from '../src/exchange/orders';
import { SYMBOL } from '../src/constants';
import { createChildLogger } from '../src/utils/logger';
import type { Trade } from '../src/types';

const log = createChildLogger('cleanup');

async function cancelOrders(
  ids: string[],
  isStop: boolean,
): Promise<{ cancelled: number; failed: number }> {
  const exchange = getExchange();
  const params = isStop ? { stop: true } : {};
  let cancelled = 0;
  let failed = 0;

  for (const id of ids) {
    try {
      await exchange.cancelOrder(id, SYMBOL, params);
      cancelled++;
    } catch (err) {
      failed++;
      log.warn({ id, isStop, error: (err as Error).message }, 'Cancel failed');
    }
  }

  return { cancelled, failed };
}

async function main(): Promise<void> {
  const exchange = getExchange();

  // 1. Load open trades from DB
  const { data: openTrades, error } = await supabase
    .from('trades')
    .select('*')
    .eq('status', 'open');

  if (error) throw new Error(`Failed to load trades: ${error.message}`);
  const trades = (openTrades ?? []) as Trade[];
  log.info({ count: trades.length }, 'Open trades found');

  // 2. Fetch regular (LIMIT etc.) orders
  const regularOrders = await exchange.fetchOpenOrders(SYMBOL);
  log.info({ count: regularOrders.length }, 'Regular open orders');

  // 3. Fetch algo (STOP_MARKET etc.) orders — requires stop:true param
  const algoOrders = await exchange.fetchOpenOrders(SYMBOL, undefined, undefined, { stop: true });
  log.info({ count: algoOrders.length }, 'Algo open orders (STOP_MARKET)');

  // 4. Cancel both sets
  const regularResult = await cancelOrders(regularOrders.map((o) => o.id), false);
  log.info(regularResult, 'Regular orders cancelled');

  const algoResult = await cancelOrders(algoOrders.map((o) => o.id), true);
  log.info(algoResult, 'Algo orders cancelled');

  // 5. Verify clean state
  const remainingRegular = await exchange.fetchOpenOrders(SYMBOL);
  const remainingAlgo = await exchange.fetchOpenOrders(SYMBOL, undefined, undefined, { stop: true });
  log.info(
    { remainingRegular: remainingRegular.length, remainingAlgo: remainingAlgo.length },
    'Remaining after cleanup',
  );

  if (remainingRegular.length > 0 || remainingAlgo.length > 0) {
    log.warn('Some orders could not be cancelled; aborting re-placement');
    return;
  }

  // 6. Re-place fresh SL + TP per open trade
  for (const trade of trades) {
    log.info({ tradeId: trade.id, sl: trade.sl_price, tp: trade.tp_price }, 'Re-placing protection orders');

    const { slOrderId, tpOrderId } = await placeProtectionOrders(
      trade.side,
      trade.position_size,
      trade.sl_price,
      trade.tp_price,
    );

    const { error: updateError } = await supabase
      .from('trades')
      .update({ sl_order_id: slOrderId, tp_order_id: tpOrderId })
      .eq('id', trade.id);

    if (updateError) {
      log.error({ tradeId: trade.id, error: updateError.message }, 'Failed to update trade');
    } else {
      log.info({ tradeId: trade.id, slOrderId, tpOrderId }, 'Trade updated with new order IDs');
    }
  }

  log.info('Cleanup complete. You can now restart the bot.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    log.error(err, 'Cleanup failed');
    process.exit(1);
  });

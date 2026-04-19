/**
 * Diagnostic: uses Binance Futures RAW endpoint to list every open order.
 * Bypasses CCXT parsing so we can see what the exchange actually returns.
 *
 * Run with: npx tsx scripts/diagnose-orders.ts
 */

import { getExchange } from '../src/exchange/client';
import { createChildLogger } from '../src/utils/logger';

const log = createChildLogger('diagnose');

interface RawBinanceOrder {
  orderId: number;
  type: string;
  origType: string;
  side: string;
  positionSide: string;
  status: string;
  stopPrice: string;
  price: string;
  reduceOnly?: boolean;
  closePosition?: boolean;
}

async function main(): Promise<void> {
  const exchange = getExchange();

  // Call raw Binance endpoint — returns ALL open orders including conditional
  const raw = (await (exchange as unknown as {
    fapiPrivateGetOpenOrders: (params: { symbol: string }) => Promise<RawBinanceOrder[]>;
  }).fapiPrivateGetOpenOrders({ symbol: 'BTCUSDT' }));

  log.info({ total: raw.length }, 'Total open orders on Binance Futures demo');

  // Group by type so we can see stop vs limit
  const byType = new Map<string, number>();
  for (const order of raw) {
    const key = order.type ?? order.origType ?? 'UNKNOWN';
    byType.set(key, (byType.get(key) ?? 0) + 1);
  }

  log.info({ counts: Object.fromEntries(byType) }, 'Orders by type');

  // Show first 5 of each
  const printed = new Map<string, number>();
  for (const order of raw) {
    const key = order.type ?? order.origType ?? 'UNKNOWN';
    const shown = printed.get(key) ?? 0;
    if (shown < 3) {
      log.info({
        orderId: order.orderId,
        type: order.type,
        origType: order.origType,
        side: order.side,
        positionSide: order.positionSide,
        stopPrice: order.stopPrice,
        price: order.price,
        status: order.status,
      }, `Sample ${key} order`);
      printed.set(key, shown + 1);
    }
  }

  // CCXT fetchOpenOrders (regular orders only — old endpoint)
  const ccxtRegular = await exchange.fetchOpenOrders('BTC/USDT');
  log.info({ count: ccxtRegular.length }, 'CCXT regular orders');

  // CCXT fetchOpenOrders with stop:true (algo orders — NEW endpoint)
  const ccxtAlgo = await exchange.fetchOpenOrders('BTC/USDT', undefined, undefined, { stop: true });
  log.info({ count: ccxtAlgo.length, ids: ccxtAlgo.map((o) => o.id) }, 'CCXT algo orders (stop:true)');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    log.error(err, 'Diagnostic failed');
    process.exit(1);
  });

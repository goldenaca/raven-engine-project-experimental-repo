/**
 * Check for orphan positions on Binance Demo:
 *   - Open positions on the exchange that the bot doesn't know about
 *   - Open orders (SL/TP) that don't correspond to any open trade in the DB
 */
import { getExchange } from '../src/exchange/client';
import { supabase } from '../src/db/client';
import { SYMBOL } from '../src/constants';

interface BinancePosition {
  symbol: string;
  side: string;
  contracts: number | string;
  notional?: number | string;
  entryPrice?: number | string;
  markPrice?: number | string;
  unrealizedPnl?: number | string;
}

interface BinanceOrder {
  id: string;
  type: string;
  side: string;
  price: number;
  amount: number;
  status: string;
  info?: Record<string, unknown>;
}

function header(t: string): void {
  console.log('\n' + '═'.repeat(90));
  console.log(t);
  console.log('═'.repeat(90));
}

(async () => {
  const exchange = getExchange();

  // ── 1. Fetch all open positions on the exchange ──
  header('1. OPEN POSITIONS ON BINANCE DEMO');
  const positions = (await exchange.fetchPositions([SYMBOL])) as unknown as BinancePosition[];
  const openPositions = positions.filter(p => parseFloat(String(p.contracts)) > 0);

  if (openPositions.length === 0) {
    console.log('  ✓ No open positions on the exchange');
  } else {
    console.log(`  ⚠️  ${openPositions.length} OPEN position(s) found:`);
    for (const p of openPositions) {
      console.log(`    side=${p.side}  contracts=${p.contracts}  entry=$${p.entryPrice}  mark=$${p.markPrice}  uPnL=$${p.unrealizedPnl}`);
    }
  }

  // ── 2. Fetch all open orders on the exchange (limit + algo/stop) ──
  header('2. OPEN ORDERS ON BINANCE DEMO (limit + stop)');

  // Regular limit orders
  const limitOrders = (await exchange.fetchOpenOrders(SYMBOL)) as unknown as BinanceOrder[];

  // Conditional/algo orders (stop-market) — separate endpoint on Binance Futures
  let algoOrders: Array<Record<string, unknown>> = [];
  try {
    type Raw = { fapiPrivateGetOpenOrders: (params: { symbol: string }) => Promise<Array<Record<string, unknown>>> };
    const raw = await (exchange as unknown as Raw).fapiPrivateGetOpenOrders({ symbol: 'BTCUSDT' });
    algoOrders = raw.filter(o =>
      ['STOP_MARKET', 'TAKE_PROFIT_MARKET', 'STOP', 'TAKE_PROFIT', 'TRAILING_STOP_MARKET'].includes(String(o.type ?? o.origType ?? '')),
    );
  } catch (err) {
    console.log(`  (could not fetch algo orders: ${(err as Error).message})`);
  }

  console.log(`  Limit orders open: ${limitOrders.length}`);
  for (const o of limitOrders) {
    console.log(`    id=${o.id}  type=${o.type}  side=${o.side}  amount=${o.amount}  price=$${o.price}`);
  }
  console.log(`  Algo (stop) orders open: ${algoOrders.length}`);
  for (const o of algoOrders) {
    console.log(`    id=${o.orderId}  type=${o.type ?? o.origType}  side=${o.side}  qty=${o.origQty}  stopPrice=$${o.stopPrice}`);
  }

  // ── 3. Compare with DB state ──
  header('3. CROSS-REFERENCE WITH DB STATE');
  const { data: openTrades } = await supabase
    .from('trades')
    .select('id, side, status, entry_price, position_size, sl_order_id, tp_order_id')
    .in('status', ['open', 'pending']);

  console.log(`  DB shows ${(openTrades ?? []).length} open/pending trades:`);
  for (const t of openTrades ?? []) {
    console.log(`    id=${t.id}  side=${t.side}  status=${t.status}  size=${t.position_size}  sl_id=${t.sl_order_id}  tp_id=${t.tp_order_id}`);
  }

  // Find orphans
  const dbOrderIds = new Set<string>();
  for (const t of openTrades ?? []) {
    if (t.sl_order_id) dbOrderIds.add(String(t.sl_order_id));
    if (t.tp_order_id) dbOrderIds.add(String(t.tp_order_id));
  }
  const orphanLimits = limitOrders.filter(o => !dbOrderIds.has(String(o.id)));
  const orphanAlgos = algoOrders.filter(o => !dbOrderIds.has(String(o.orderId)));

  console.log('\n  → Orphan analysis:');
  if (orphanLimits.length === 0 && orphanAlgos.length === 0 && openPositions.length === 0) {
    console.log('    ✓ Exchange is clean — no orphans');
  } else {
    if (openPositions.length > 0 && (openTrades ?? []).length === 0) {
      console.log(`    ⚠️  ${openPositions.length} open position(s) on exchange but NO open trades in DB`);
    }
    if (orphanLimits.length > 0) {
      console.log(`    ⚠️  ${orphanLimits.length} orphan limit order(s) on exchange (not tracked by DB)`);
      for (const o of orphanLimits) console.log(`        id=${o.id}  side=${o.side}  amount=${o.amount}  price=$${o.price}`);
    }
    if (orphanAlgos.length > 0) {
      console.log(`    ⚠️  ${orphanAlgos.length} orphan algo (stop) order(s) on exchange`);
      for (const o of orphanAlgos) console.log(`        id=${o.orderId}  type=${o.type ?? o.origType}  qty=${o.origQty}`);
    }
  }

  process.exit(0);
})();

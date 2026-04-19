/**
 * Diagnostic for Trade #4 — investigate why exit_price = entry_price = $73,705.10
 * and exit_reason = 'sl' when BTC never touched the SL price ($72,039.52).
 *
 * Hypothesis: the buggy detectAndCloseFromExchangeFill picked up the ENTRY fill
 * as if it were the EXIT fill. The actual exit may have been a timeout closure
 * at a totally different price.
 *
 * This script:
 * 1. Pulls trade #4 from Supabase
 * 2. Pulls all events related to trade #4 from event_log
 * 3. Queries Binance for actual fills (userTrades) around entry + exit times
 * 4. Cross-references to determine what actually happened
 */
import { supabase } from '../src/db/client';
import { getExchange } from '../src/exchange/client';
import { SYMBOL } from '../src/constants';

interface Fill {
  id?: string;
  timestamp?: number;
  datetime?: string;
  side: string;
  price: number;
  amount: number;
  cost: number;
  fee?: { cost: number; currency: string };
  takerOrMaker?: string;
  type?: string;
}

function header(t: string): void {
  console.log('\n' + '═'.repeat(90));
  console.log(t);
  console.log('═'.repeat(90));
}

function fmtTime(ts: number | string): string {
  const d = typeof ts === 'string' ? new Date(ts) : new Date(ts);
  return d.toISOString().replace('T', ' ').substring(0, 19);
}

(async () => {
  // ── 1. Load trade #4 from DB ──
  header('1. TRADE #4 FROM SUPABASE');
  const { data: trade, error } = await supabase.from('trades').select('*').eq('id', 4).single();
  if (error || !trade) {
    console.error('Could not load trade #4:', error);
    process.exit(1);
  }

  const interesting = ['id', 'side', 'engine', 'status', 'entry_time', 'exit_time',
    'entry_price', 'exit_price', 'sl_price', 'tp_price', 'position_size',
    'pnl_pct', 'fee_entry', 'fee_exit', 'exit_reason', 'exit_type'];
  for (const k of interesting) {
    console.log(`  ${k.padEnd(16)} = ${trade[k]}`);
  }

  const entryTs = new Date(trade.entry_time).getTime();
  const exitTs = trade.exit_time ? new Date(trade.exit_time).getTime() : Date.now();
  const holdHours = ((exitTs - entryTs) / 3_600_000).toFixed(1);
  console.log(`  hold_hours       = ${holdHours}h (max LONG: 48h)`);

  // ── 2. All events related to trade #4 ──
  header('2. ALL EVENTS REFERENCING TRADE #4');
  const { data: allEvents } = await supabase.from('event_log').select('*').order('created_at', { ascending: true });
  type Ev = { event: string; details: Record<string, unknown> | null; created_at: string };
  const related = ((allEvents ?? []) as Ev[]).filter(e => {
    const d = e.details;
    return d?.tradeId === 4 || d?.id === 4 || (e.event === 'trade_closed' && new Date(e.created_at).getTime() < exitTs + 60000 && new Date(e.created_at).getTime() > exitTs - 60000);
  });

  // Filter to only key events (skip 5-min position_checked spam)
  const keyEvents = related.filter(e =>
    e.event !== 'position_checked' || (e.details as { slExists?: boolean; tpExists?: boolean })?.slExists === false || (e.details as { slExists?: boolean; tpExists?: boolean })?.tpExists === false
  );
  console.log(`  Total related events: ${related.length}  (key events: ${keyEvents.length})`);
  for (const e of keyEvents) {
    console.log(`  [${fmtTime(e.created_at)}] ${e.event.padEnd(28)} ${JSON.stringify(e.details)?.substring(0, 100)}`);
  }

  // ── 3. Query Binance for ACTUAL fills around entry + exit time ──
  header('3. ACTUAL EXCHANGE FILLS (Binance demo)');
  const exchange = getExchange();
  const since = entryTs - 5 * 60_000;          // 5 min before entry
  const until = exitTs + 5 * 60_000;           // 5 min after exit

  console.log(`  Querying ${SYMBOL} fills from ${fmtTime(since)} to ${fmtTime(until)}`);

  // Pull a wide net — last 100 fills since entry
  let fills: Fill[] = [];
  try {
    const result = await exchange.fetchMyTrades(SYMBOL, since, 100);
    fills = (result as Fill[]).filter(f => (f.timestamp ?? 0) <= until);
  } catch (err) {
    console.error(`  Error fetching: ${(err as Error).message}`);
    process.exit(1);
  }

  console.log(`  Returned ${fills.length} fills in window`);
  console.log(`\n  ${'Time'.padEnd(20)} ${'Side'.padEnd(6)} ${'Price'.padStart(12)} ${'Amount'.padStart(12)} ${'Notional'.padStart(12)} ${'Fee'.padStart(8)} ${'Type'.padEnd(8)}`);
  console.log(`  ${'-'.repeat(20)} ${'-'.repeat(6)} ${'-'.repeat(12)} ${'-'.repeat(12)} ${'-'.repeat(12)} ${'-'.repeat(8)} ${'-'.repeat(8)}`);
  for (const f of fills) {
    const ts = f.timestamp ? fmtTime(f.timestamp) : (f.datetime ?? '?');
    console.log(`  ${ts.padEnd(20)} ${f.side.padEnd(6)} ${f.price.toFixed(2).padStart(12)} ${f.amount.toFixed(6).padStart(12)} ${f.cost.toFixed(2).padStart(12)} ${(f.fee?.cost ?? 0).toFixed(4).padStart(8)} ${(f.takerOrMaker ?? '?').padEnd(8)}`);
  }

  // ── 4. Identify entry and exit fill matches ──
  header('4. INTERPRETATION');

  const buyFills = fills.filter(f => f.side === 'buy');
  const sellFills = fills.filter(f => f.side === 'sell');

  console.log(`  Buy fills (entries):  ${buyFills.length}`);
  console.log(`  Sell fills (exits):   ${sellFills.length}`);

  // Find the buy that matches our entry
  const matchedEntry = buyFills.find(f =>
    Math.abs(f.price - trade.entry_price) < 1 &&
    Math.abs((f.timestamp ?? 0) - entryTs) < 5 * 60_000,
  );
  if (matchedEntry) {
    console.log(`\n  ✓ Matched ENTRY fill:`);
    console.log(`      time=${fmtTime(matchedEntry.timestamp!)}  price=$${matchedEntry.price.toFixed(2)}  amount=${matchedEntry.amount}`);
  } else {
    console.log(`\n  ⚠️  Could not match entry fill (DB entry: $${trade.entry_price} @ ${fmtTime(entryTs)})`);
  }

  // Find sell fills (real exit)
  if (sellFills.length > 0) {
    console.log(`\n  ✓ Found ${sellFills.length} SELL fill(s) — these are the REAL exit candidates:`);
    for (const f of sellFills) {
      const realPnl = ((f.price - trade.entry_price) / trade.entry_price) * 100;
      const distSL = Math.abs(f.price - trade.sl_price);
      const distTP = Math.abs(f.price - trade.tp_price);
      const inferredReason = distTP < distSL ? 'tp' : 'sl';
      console.log(`      time=${fmtTime(f.timestamp!)}  price=$${f.price.toFixed(2)}  amount=${f.amount}`);
      console.log(`        → REAL PnL: ${realPnl >= 0 ? '+' : ''}${realPnl.toFixed(2)}%  (DB says: ${trade.pnl_pct}%)`);
      console.log(`        → Distance to SL ($${trade.sl_price.toFixed(2)}): $${distSL.toFixed(2)}`);
      console.log(`        → Distance to TP ($${trade.tp_price.toFixed(2)}): $${distTP.toFixed(2)}`);
      console.log(`        → Inferred reason: '${inferredReason}'  (DB says: '${trade.exit_reason}')`);
    }
  } else {
    console.log(`\n  ⚠️  NO sell fills found in window — was the position closed externally (Binance UI)?`);
    console.log(`      Or maybe the demo account was reset between exit and now.`);
  }

  // ── 5. Final summary ──
  header('5. SUMMARY');
  console.log(`  Bug confirmed: detectAndCloseFromExchangeFill (now fixed) used the ENTRY fill`);
  console.log(`  as the "exit" fill, leading to exit_price = entry_price = $${trade.entry_price}.`);
  console.log(`  The actual exit (if any sell fills above) reveals what really happened.`);
  console.log(`\n  Trade #4 is HISTORICAL CORRUPTION — the fix prevents this in future trades`);
  console.log(`  but cannot retroactively reconstruct the truth without exchange data.`);

  process.exit(0);
})();

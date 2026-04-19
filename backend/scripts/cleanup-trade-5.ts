import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Real manual-close data from Binance fills (find-trade5-manual-close.ts output)
const TRADE_ID = 5;
const EXIT_PRICE = 74900.4;
const EXIT_TS = '2026-04-19T18:04:53.377Z';
const EXIT_FEE = 0.75799204;
const ENTRY_PRICE = 75895.6;
const SIDE: 'long' = 'long';

function calcPnlPct(side: 'long' | 'short', entry: number, exit: number): number {
  return side === 'long' ? (exit - entry) / entry : (entry - exit) / entry;
}

async function main() {
  const pnlPct = calcPnlPct(SIDE, ENTRY_PRICE, EXIT_PRICE);
  const pnlAbs = 0.0253 * (EXIT_PRICE - ENTRY_PRICE); // rough, for the log

  console.log('=== Trade #5 cleanup ===');
  console.log(`exit_price : $${EXIT_PRICE}`);
  console.log(`exit_time  : ${EXIT_TS}`);
  console.log(`fee_exit   : $${EXIT_FEE}`);
  console.log(`pnl_pct    : ${(pnlPct * 100).toFixed(3)}%`);
  console.log(`pnl_abs    : ~$${pnlAbs.toFixed(2)}`);

  // 1. Close trade #5 with the real exit data
  const { error: tradeErr } = await sb
    .from('trades')
    .update({
      exit_price: EXIT_PRICE,
      exit_time: EXIT_TS,
      exit_reason: 'manual_cleanup',
      exit_type: 'market_manual',
      pnl_pct: pnlPct,
      fee_exit: EXIT_FEE,
      status: 'closed',
    })
    .eq('id', TRADE_ID)
    .eq('status', 'open');
  if (tradeErr) { console.error('trade update error:', tradeErr); process.exit(1); }
  console.log('\n✓ trade #5 marked as closed');

  // 2. Update last_trade_closed_at so cooldown logic uses the real exit time
  const { error: stateErr } = await sb
    .from('bot_state')
    .update({ value: EXIT_TS })
    .eq('key', 'last_trade_closed_at');
  if (stateErr) { console.error('state update error:', stateErr); process.exit(1); }
  console.log('✓ bot_state.last_trade_closed_at updated');

  // 3. Log the cleanup so it's traceable in event_log
  const { error: evErr } = await sb
    .from('event_log')
    .insert({
      event: 'manual_cleanup',
      engine: 'long_4h',
      details: {
        tradeId: TRADE_ID,
        reason: 'closeMarket symbol-filter bug caused phantom trade — closed manually on Binance, now reconciled in DB',
        exitPrice: EXIT_PRICE,
        exitTs: EXIT_TS,
        pnlPct: Number((pnlPct * 100).toFixed(4)),
      },
    });
  if (evErr) { console.error('event_log insert error:', evErr); process.exit(1); }
  console.log('✓ event_log entry created');

  // 4. Verify
  const { data: verify } = await sb.from('trades').select('id,status,exit_price,exit_reason,pnl_pct').eq('id', TRADE_ID).single();
  console.log('\n=== Verification ===');
  console.log(JSON.stringify(verify, null, 2));

  const { data: openNow } = await sb.from('trades').select('id').eq('status', 'open');
  console.log(`\nremaining open trades: ${openNow?.length ?? 0}`);
}

main().catch(e => { console.error(e); process.exit(1); });

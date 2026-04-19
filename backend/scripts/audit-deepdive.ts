/**
 * Deep-dive follow-up to audit-live-state.ts.
 * Investigates specific anomalies found: PnL=0 on SL, loop_error, low accept rate.
 */
import { supabase } from '../src/db/client';

function header(title: string): void {
  console.log('\n' + '═'.repeat(90));
  console.log(title);
  console.log('═'.repeat(90));
}

async function main(): Promise<void> {
  // ── 1. Full detail of trade id=4 (PnL=0 on SL) ──
  header('1. TRADE id=4 FULL DETAIL (PnL 0.00% on SL hit — suspicious)');
  const { data: trade } = await supabase.from('trades').select('*').eq('id', 4).single();
  if (trade) {
    for (const [k, v] of Object.entries(trade)) {
      if (v !== null && v !== undefined) {
        const display = typeof v === 'object' ? JSON.stringify(v).substring(0, 100) : String(v);
        console.log(`  ${k.padEnd(24)} = ${display}`);
      }
    }
  }

  // ── 2. All events related to trade id=4 ──
  header('2. EVENT TIMELINE FOR TRADE id=4');
  const { data: events } = await supabase
    .from('event_log')
    .select('*')
    .order('created_at', { ascending: true });
  if (events) {
    for (const e of events) {
      const meta = (e as { details: Record<string, unknown> | null }).details;
      const relatedToTrade4 = meta?.tradeId === 4 || meta?.trade_id === 4 || meta?.id === 4 || e.event.includes('long') || e.event === 'trade_closed' || e.event === 'exit_detected';
      if (relatedToTrade4) {
        console.log(`  [${e.created_at.substring(0, 19)}] ${e.event.padEnd(28)} meta=${JSON.stringify(meta)?.substring(0, 100)}`);
      }
    }
  }

  // ── 3. The loop_error details ──
  header('3. LOOP ERROR DETAILS');
  const { data: errors } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'loop_error')
    .order('created_at', { ascending: false })
    .limit(5);
  if (errors && errors.length > 0) {
    for (const e of errors) {
      console.log(`  [${e.created_at.substring(0, 19)}]`);
      console.log(`  metadata (raw): ${JSON.stringify(e.details, null, 2)}`);
    }
  } else {
    console.log('  (no loop_error events found)');
  }

  // ── 4. All ml_rejected with full metadata ──
  header('4. ML_REJECTED DETAILS (last 24h — why 0% accept rate?)');
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: rejected } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'ml_rejected')
    .gt('created_at', since)
    .order('created_at', { ascending: false });
  if (rejected && rejected.length > 0) {
    for (const e of rejected) {
      console.log(`  [${e.created_at.substring(0, 19)}] ${e.engine ?? ''}`);
      console.log(`    meta: ${JSON.stringify(e.details)}`);
    }
  }

  // ── 5. All *_skipped with full metadata ──
  header('5. SKIPPED DETAILS (last 24h — 9 skips, reasons?)');
  const { data: skipped } = await supabase
    .from('event_log')
    .select('*')
    .or('event.eq.long_skipped,event.eq.short_skipped')
    .gt('created_at', since)
    .order('created_at', { ascending: false });
  if (skipped && skipped.length > 0) {
    for (const e of skipped) {
      console.log(`  [${e.created_at.substring(0, 19)}] ${e.event.padEnd(16)} ${JSON.stringify(e.details)}`);
    }
  }

  // ── 6. position_timeout — which trade? ──
  header('6. POSITION_TIMEOUT DETAILS');
  const { data: timeouts } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'position_timeout')
    .order('created_at', { ascending: false })
    .limit(5);
  if (timeouts && timeouts.length > 0) {
    for (const e of timeouts) {
      console.log(`  [${e.created_at.substring(0, 19)}] meta=${JSON.stringify(e.details)}`);
    }
  }

  // ── 7. Recent candle_close events to check cadence ──
  header('7. CANDLE CLOSE EVENTS (last 24h — is the bot running?)');
  const { data: cc } = await supabase
    .from('event_log')
    .select('*')
    .or('event.eq.candle_close_2h,event.eq.candle_close_4h')
    .gt('created_at', since)
    .order('created_at', { ascending: true });
  if (cc) {
    console.log(`  Total candle close events: ${cc.length}`);
    console.log(`  First: ${cc[0]?.created_at}`);
    console.log(`  Last:  ${cc[cc.length - 1]?.created_at}`);
    // Show intervals
    for (let i = 0; i < cc.length; i++) {
      const e = cc[i];
      console.log(`    [${e.created_at.substring(11, 19)}] ${e.event} meta=${JSON.stringify(e.details)}`);
    }
  }

  // ── 8. Summary of deprecated state keys still in DB ──
  header('8. DEPRECATED STATE KEYS (from CLAUDE.md)');
  const deprecatedKeys = ['long_regime', 'short_regime', 'long_macd_above', 'daily_macd_bull'];
  const { data: stateRows } = await supabase
    .from('bot_state')
    .select('*')
    .in('key', deprecatedKeys);
  if (stateRows && stateRows.length > 0) {
    console.log('  These state keys are in the DB but no longer used (safe to delete):');
    for (const row of stateRows) {
      console.log(`    ${row.key} = ${row.value}`);
    }
  }

  // ── 9. Trade count by model version (when was v2.1.0 deployed?) ──
  header('9. TRADES BY MODEL VERSION + TIMELINE');
  const { data: allTrades } = await supabase
    .from('trades')
    .select('id, ml_model_version, created_at, entry_time')
    .order('created_at', { ascending: true });
  if (allTrades) {
    for (const t of allTrades) {
      console.log(`  id=${String(t.id).padEnd(4)} v=${t.ml_model_version ?? 'null'}  time=${t.created_at?.substring(0, 19)}`);
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Error:', err);
    process.exit(1);
  });

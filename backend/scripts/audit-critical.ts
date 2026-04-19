import { supabase } from '../src/db/client';

function header(t: string): void {
  console.log('\n' + '═'.repeat(90));
  console.log(t);
  console.log('═'.repeat(90));
}

(async () => {
  // ── 1. Close events for trade 4 ──
  header('1. TRADE id=4 CLOSE EVENTS (to understand pnl=0, exit_reason=sl anomaly)');
  const { data: closeEvents } = await supabase
    .from('event_log')
    .select('*')
    .or('event.eq.position_timeout,event.eq.exit_detected,event.eq.trade_closed,event.eq.sl_replaced,event.eq.tp_replaced,event.eq.sl_failed,event.eq.loop_error')
    .order('created_at', { ascending: true });

  type Row = { event: string; engine: string | null; details: Record<string, unknown> | null; created_at: string };
  for (const e of (closeEvents ?? []) as Row[]) {
    const d = JSON.stringify(e.details);
    console.log(`  [${e.created_at.substring(0, 19)}] ${e.event.padEnd(22)} ${d}`);
  }

  // ── 2. Last few position_checked before close ──
  header('2. LAST 10 position_checked BEFORE CLOSE (~14:40:05 on 04-17)');
  const { data: lastChecks } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'position_checked')
    .lt('created_at', '2026-04-17T14:45:00')
    .order('created_at', { ascending: false })
    .limit(10);
  for (const e of ((lastChecks ?? []) as Row[]).reverse()) {
    const d = JSON.stringify(e.details);
    console.log(`  [${e.created_at.substring(0, 19)}] ${d}`);
  }

  // ── 3. Error events details ──
  header('3. ALL loop_error EVENTS FULL DETAILS');
  const { data: errs } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'loop_error')
    .order('created_at', { ascending: false });
  for (const e of (errs ?? []) as Row[]) {
    console.log(`\n  [${e.created_at.substring(0, 19)}]`);
    console.log(`  details:`, JSON.stringify(e.details, null, 4));
  }

  // ── 4. Full ml_rejected details (last 24h) ──
  header('4. ML_REJECTED FULL DETAILS (last 24h)');
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: rej } = await supabase
    .from('event_log')
    .select('*')
    .eq('event', 'ml_rejected')
    .gt('created_at', since)
    .order('created_at', { ascending: false });
  for (const e of (rej ?? []) as Row[]) {
    console.log(`  [${e.created_at.substring(0, 19)}] ${e.engine} → ${JSON.stringify(e.details)}`);
  }

  // ── 5. Skipped reasons ──
  header('5. ALL SKIPPED REASONS (last 24h)');
  const { data: sk } = await supabase
    .from('event_log')
    .select('*')
    .or('event.eq.long_skipped,event.eq.short_skipped')
    .gt('created_at', since)
    .order('created_at', { ascending: false });
  for (const e of (sk ?? []) as Row[]) {
    console.log(`  [${e.created_at.substring(0, 19)}] ${e.event.padEnd(14)} ${JSON.stringify(e.details)}`);
  }

  // ── 6. State anomaly check ──
  header('6. STATE ANOMALY: consecutive_losses_long = 3 but only 1 trade closed?');
  const { data: allTrades } = await supabase
    .from('trades')
    .select('id, side, status, pnl_pct, created_at')
    .order('created_at', { ascending: true });
  console.log(`  Total trades in DB: ${(allTrades ?? []).length}`);
  type Trade = { id: number; side: string; status: string; pnl_pct: number | null; created_at: string };
  const longClosed = ((allTrades ?? []) as Trade[]).filter(t => t.side === 'long' && t.status === 'closed');
  console.log(`  LONG closed trades: ${longClosed.length}`);
  for (const t of longClosed) {
    console.log(`    id=${t.id}  pnl=${t.pnl_pct}  time=${t.created_at.substring(0, 19)}`);
  }
})();

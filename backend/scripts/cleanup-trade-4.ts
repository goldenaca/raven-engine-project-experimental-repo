/**
 * Cleanup of corrupted trade #4 + related state.
 *
 * What it does (in --apply mode):
 *  1. DELETE trade #4 from `trades` table (corrupted: exit=entry, fake SL hit, no real exit fill)
 *  2. DELETE related event_log rows referencing tradeId=4 in details (optional, prunes spam)
 *  3. RESET bot_state keys that became stale because of the fake closure:
 *       - consecutive_losses_long: 3 → 0 (the fake SL inflated this counter)
 *       - cooldown_until_long: clear (timestamp from the fake closure)
 *  4. DELETE deprecated state keys still in DB (cosmetic):
 *       long_regime, short_regime, long_macd_above, daily_macd_bull
 *
 * What it does NOT touch:
 *  - Trade #5 (currently open, real position on exchange)
 *  - Daily indicator cache (daily_rsi, daily_adx, etc.)
 *  - ml_last_accepted_* flags
 *  - SHORT engine state
 *
 * Usage:
 *   npx tsx scripts/cleanup-trade-4.ts            # DRY RUN (preview only)
 *   npx tsx scripts/cleanup-trade-4.ts --apply    # actually mutate DB
 */
import { supabase } from '../src/db/client';

const APPLY = process.argv.includes('--apply');

async function main(): Promise<void> {
  console.log('\n' + (APPLY
    ? '⚠️  APPLY MODE — DB will be mutated'
    : '🔍 DRY RUN — no changes will be applied (use --apply to commit)') + '\n');

  // ─── 0. Sanity check: confirm trade #4 still exists and trade #5 is the open one ───
  console.log('[0] Sanity check on current trades');
  const { data: t4 } = await supabase.from('trades').select('id, side, status, entry_price, exit_price, pnl_pct').eq('id', 4).maybeSingle();
  const { data: t5 } = await supabase.from('trades').select('id, status').eq('id', 5).maybeSingle();
  if (!t4) {
    console.log('    Trade #4 not found — already deleted?');
  } else {
    console.log(`    Trade #4: side=${t4.side} status=${t4.status} pnl=${t4.pnl_pct}%`);
  }
  if (t5) {
    console.log(`    Trade #5: status=${t5.status} (will NOT be touched)`);
  } else {
    console.log('    Trade #5 not found — verify before continuing');
  }

  // ─── 1. Count event_log rows referencing trade 4 (for reporting) ───
  console.log('\n[1] Counting event_log rows for tradeId=4');
  const { data: tradeEvents } = await supabase
    .from('event_log')
    .select('id, event, details');
  const ev4 = ((tradeEvents ?? []) as Array<{ id: number; event: string; details: Record<string, unknown> | null }>)
    .filter(e => e.details?.tradeId === 4);
  console.log(`    Found ${ev4.length} event_log rows referencing tradeId=4`);

  // ─── 2. Delete trade #4 (if exists) ───
  console.log('\n[2] Delete trade #4');
  if (APPLY && t4) {
    const { error } = await supabase.from('trades').delete().eq('id', 4);
    if (error) console.log(`    ❌ ${error.message}`);
    else console.log('    ✓ Deleted');
  } else {
    console.log(t4 ? '    [dry-run] would DELETE trade #4' : '    (already absent)');
  }

  // ─── 3. Delete event_log rows referencing trade 4 ───
  console.log('\n[3] Delete event_log rows for tradeId=4');
  if (APPLY && ev4.length > 0) {
    const ids = ev4.map(e => e.id);
    const { error } = await supabase.from('event_log').delete().in('id', ids);
    if (error) console.log(`    ❌ ${error.message}`);
    else console.log(`    ✓ Deleted ${ids.length} event rows`);
  } else {
    console.log(`    [dry-run] would DELETE ${ev4.length} event rows`);
  }

  // ─── 4. Reset stale state keys ───
  console.log('\n[4] Reset stale state keys');
  const stateUpdates: Array<{ key: string; value: string | null; action: string }> = [
    { key: 'consecutive_losses_long', value: '0', action: 'reset to "0" (was inflated by fake SL)' },
    { key: 'consecutive_losses_short', value: '0', action: 'reset to "0" (cosmetic; should already be 0)' },
    { key: 'cooldown_until_long', value: '', action: 'clear (stale timestamp from fake closure)' },
  ];
  for (const u of stateUpdates) {
    if (APPLY) {
      await supabase.from('bot_state').update({ value: u.value }).eq('key', u.key);
    }
    console.log(`    [${APPLY ? 'applied' : 'dry-run'}] ${u.key} → "${u.value}" (${u.action})`);
  }

  // ─── 5. Delete deprecated state keys ───
  console.log('\n[5] Delete deprecated state keys');
  const deprecated = ['long_regime', 'short_regime', 'long_macd_above', 'daily_macd_bull'];
  if (APPLY) {
    const { error } = await supabase.from('bot_state').delete().in('key', deprecated);
    if (error) console.log(`    ❌ ${error.message}`);
    else console.log(`    ✓ Deleted: ${deprecated.join(', ')}`);
  } else {
    console.log(`    [dry-run] would DELETE keys: ${deprecated.join(', ')}`);
  }

  // ─── 6. Final state snapshot ───
  console.log('\n[6] Post-cleanup state snapshot');
  const { data: finalState } = await supabase.from('bot_state').select('key, value');
  if (finalState) {
    const interesting = (finalState as Array<{ key: string; value: string }>)
      .filter(r => r.key.startsWith('consecutive_') || r.key.startsWith('cooldown_') || r.key.startsWith('long_') || r.key.startsWith('short_') || r.key.startsWith('ml_'));
    for (const r of interesting.sort((a, b) => a.key.localeCompare(b.key))) {
      console.log(`    ${r.key.padEnd(28)} = "${r.value}"`);
    }
  }

  const { data: remainingTrades } = await supabase.from('trades').select('id, status').order('id');
  console.log(`\n    Remaining trades: ${(remainingTrades ?? []).map(t => `#${t.id}(${t.status})`).join(', ')}`);

  console.log('\n' + (APPLY ? '✅ Cleanup applied' : '(dry-run complete — re-run with --apply to commit)') + '\n');
  process.exit(0);
}

main().catch(err => {
  console.error('❌', err);
  process.exit(1);
});

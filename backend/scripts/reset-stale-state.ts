/**
 * Reset stale state discovered during audit:
 *   1. consecutive_losses_long = 3 (stale, only 1 trade in DB)
 *   2. consecutive_losses_short = 0 (already OK, but confirm)
 *   3. Remove deprecated keys: long_regime, short_regime, long_macd_above, daily_macd_bull
 *   4. Clear cooldown_until_long if it's in the past (already should be, but explicit)
 *
 * Run: cd backend && npx tsx scripts/reset-stale-state.ts --dry-run   # preview
 *      cd backend && npx tsx scripts/reset-stale-state.ts             # apply
 */

import { supabase } from '../src/db/client';

const DRY_RUN = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  console.log(DRY_RUN ? '🔍 DRY RUN — no changes will be applied\n' : '⚠️  APPLYING CHANGES\n');

  // 1. Reset consecutive_losses_long
  if (!DRY_RUN) {
    await supabase.from('bot_state').update({ value: '0' }).eq('key', 'consecutive_losses_long');
  }
  console.log('[1] consecutive_losses_long → "0"');

  // 2. Confirm consecutive_losses_short (should already be 0)
  if (!DRY_RUN) {
    await supabase.from('bot_state').update({ value: '0' }).eq('key', 'consecutive_losses_short');
  }
  console.log('[2] consecutive_losses_short → "0"');

  // 3. Delete deprecated keys (from CLAUDE.md: "state keys still in DB but no longer read/written")
  const deprecated = ['long_regime', 'short_regime', 'long_macd_above', 'daily_macd_bull'];
  if (!DRY_RUN) {
    await supabase.from('bot_state').delete().in('key', deprecated);
  }
  console.log(`[3] Deleted deprecated keys: ${deprecated.join(', ')}`);

  // 4. Clear any stale cooldowns that are already in the past (cosmetic; the
  // guard reads them correctly either way, but makes the UI cleaner)
  const now = new Date().toISOString();
  for (const key of ['cooldown_until_long', 'cooldown_until_short']) {
    const { data } = await supabase.from('bot_state').select('value').eq('key', key).single();
    const v = (data as { value: string } | null)?.value;
    if (v && v < now) {
      if (!DRY_RUN) {
        await supabase.from('bot_state').update({ value: '' }).eq('key', key);
      }
      console.log(`[4] ${key} was stale (${v}) → cleared`);
    } else {
      console.log(`[4] ${key} ok (value="${v ?? ''}")`);
    }
  }

  console.log('\n' + (DRY_RUN ? '(dry-run, nothing changed)' : '✅ done'));
  process.exit(0);
}

main();

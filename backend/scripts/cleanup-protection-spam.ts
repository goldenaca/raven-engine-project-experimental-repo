import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const APPLY = process.argv.includes('--apply');
const EVENT_NAME = 'protection_orders_missing_no_fill';

async function main() {
  const { data: rows, count, error: selectErr } = await sb
    .from('event_log')
    .select('id, created_at, engine, details', { count: 'exact' })
    .eq('event', EVENT_NAME)
    .order('created_at', { ascending: true });

  if (selectErr) { console.error('select error:', selectErr); process.exit(1); }

  console.log(`Found ${count ?? 0} '${EVENT_NAME}' events`);
  if (rows && rows.length > 0) {
    const first = rows[0];
    const last = rows[rows.length - 1];
    const firstTradeId = (first.details as Record<string, unknown>)?.tradeId ?? '?';
    const lastTradeId = (last.details as Record<string, unknown>)?.tradeId ?? '?';
    console.log(`  first: ${first.created_at} (trade ${firstTradeId})`);
    console.log(`  last : ${last.created_at} (trade ${lastTradeId})`);
  }

  if (!APPLY) {
    console.log('\nDRY RUN — re-run with --apply to delete');
    return;
  }

  if (!rows || rows.length === 0) {
    console.log('\nNothing to delete.');
    return;
  }

  const { error: deleteErr } = await sb.from('event_log').delete().eq('event', EVENT_NAME);
  if (deleteErr) { console.error('delete error:', deleteErr); process.exit(1); }

  console.log(`\n✓ Deleted ${count} rows`);
}

main().catch((e) => { console.error(e); process.exit(1); });

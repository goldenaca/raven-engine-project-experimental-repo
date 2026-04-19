/**
 * Audit the live Supabase state: trades, bot_state, event_log.
 * Goal: verify the bot is running correctly after the cap 2.0 deploy
 * and the Phase 1 bug fixes. Looks for anomalies, bugs, inconsistencies.
 *
 * Run: cd backend && npx tsx scripts/audit-live-state.ts
 */

import { supabase } from '../src/db/client';
import { createChildLogger } from '../src/utils/logger';
import { ML_MAX_RISK_MULTIPLIER, ML_THRESHOLD_LONG, ML_THRESHOLD_SHORT } from '../src/constants';

const log = createChildLogger('audit');

interface Trade {
  id: number;
  side: 'long' | 'short';
  engine: string;
  entry_time: string;
  exit_time: string | null;
  entry_price: number;
  exit_price: number | null;
  sl_price: number;
  tp_price: number;
  position_size: number;
  risk_pct: number;
  vol_ratio: number | null;
  status: 'pending' | 'open' | 'closed';
  entry_type: 'limit' | 'market' | null;
  exit_type: string | null;
  exit_reason: string | null;
  pnl_pct: number | null;
  fee_entry: number | null;
  fee_exit: number | null;
  sl_order_id: string | null;
  tp_order_id: string | null;
  ml_probability: number | null;
  ml_risk_multiplier: number | null;
  ml_model_version: string | null;
  daily_rsi: number | null;
  slippage_bps: number | null;
  created_at: string;
}

interface EventLog {
  id: number;
  event: string;
  engine: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

interface BotStateRow {
  key: string;
  value: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────

function fmt(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined) return 'null';
  return n.toFixed(digits);
}

function fmtDate(iso: string | null): string {
  if (!iso) return 'null';
  return new Date(iso).toISOString().replace('T', ' ').substring(0, 19);
}

function header(title: string): void {
  console.log('\n' + '═'.repeat(90));
  console.log(title);
  console.log('═'.repeat(90));
}

// ─── Audit sections ──────────────────────────────────────────────────

async function auditBotState(): Promise<Record<string, string>> {
  header('1. BOT STATE (bot_state table)');
  const { data, error } = await supabase.from('bot_state').select('*');
  if (error) throw error;

  const state: Record<string, string> = {};
  for (const row of data as BotStateRow[]) {
    state[row.key] = row.value;
  }

  // Show all state keys
  const keys = Object.keys(state).sort();
  for (const k of keys) {
    const v = state[k];
    const display = v && v.length > 60 ? v.substring(0, 60) + '...' : v;
    console.log(`  ${k.padEnd(32)} = ${display}`);
  }

  // Sanity checks on critical keys
  console.log('\n  → Critical state checks:');
  const daily = ['daily_rsi', 'daily_adx', 'daily_bbw', 'daily_atr_p', 'daily_trend'];
  for (const k of daily) {
    const v = state[k];
    if (!v || isNaN(parseFloat(v))) {
      console.log(`    ❌ ${k} is missing or non-numeric: "${v ?? '(missing)'}"`);
    } else {
      console.log(`    ✓ ${k} = ${parseFloat(v).toFixed(2)}`);
    }
  }

  return state;
}

async function auditTrades(): Promise<Trade[]> {
  header('2. TRADES (last 50)');
  const { data, error } = await supabase
    .from('trades')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;

  const trades = (data ?? []) as Trade[];

  if (trades.length === 0) {
    console.log('  (no trades in DB)');
    return [];
  }

  const open = trades.filter(t => t.status === 'open');
  const pending = trades.filter(t => t.status === 'pending');
  const closed = trades.filter(t => t.status === 'closed');

  console.log(`  Total: ${trades.length}  |  Open: ${open.length}  Pending: ${pending.length}  Closed: ${closed.length}`);

  // Status breakdown
  console.log('\n  → Recent trades (most recent 15):');
  console.log(`  ${'ID'.padEnd(5)} ${'Side'.padEnd(6)} ${'Status'.padEnd(8)} ${'Entry'.padStart(9)} ${'Exit'.padStart(9)} ${'PnL%'.padStart(7)} ${'ML p'.padStart(6)} ${'Mult'.padStart(5)} ${'Reason'.padEnd(10)} ${'Time'.padEnd(19)}`);
  console.log(`  ${'-'.repeat(5)} ${'-'.repeat(6)} ${'-'.repeat(8)} ${'-'.repeat(9)} ${'-'.repeat(9)} ${'-'.repeat(7)} ${'-'.repeat(6)} ${'-'.repeat(5)} ${'-'.repeat(10)} ${'-'.repeat(19)}`);
  for (const t of trades.slice(0, 15)) {
    console.log(
      `  ${String(t.id).padEnd(5)} ${t.side.padEnd(6)} ${t.status.padEnd(8)} ` +
      `${fmt(t.entry_price, 1).padStart(9)} ${fmt(t.exit_price, 1).padStart(9)} ` +
      `${(t.pnl_pct != null ? (t.pnl_pct >= 0 ? '+' : '') + fmt(t.pnl_pct, 2) + '%' : '-').padStart(7)} ` +
      `${fmt(t.ml_probability, 3).padStart(6)} ${fmt(t.ml_risk_multiplier, 2).padStart(5)} ` +
      `${(t.exit_reason ?? '-').padEnd(10)} ${fmtDate(t.created_at).padEnd(19)}`
    );
  }

  return trades;
}

function auditMLMultiplier(trades: Trade[]): void {
  header('3. ML RISK MULTIPLIER VALIDATION (checking cap 2.0 deploy)');

  const withMult = trades.filter(t => t.ml_risk_multiplier != null);
  if (withMult.length === 0) {
    console.log('  (no trades with ML multiplier recorded)');
    return;
  }

  const mults = withMult.map(t => t.ml_risk_multiplier!);
  const maxMult = Math.max(...mults);
  const minMult = Math.min(...mults);
  const avgMult = mults.reduce((a, b) => a + b, 0) / mults.length;

  console.log(`  Trades with ML multiplier: ${withMult.length}`);
  console.log(`  Current ML_MAX_RISK_MULTIPLIER constant: ${ML_MAX_RISK_MULTIPLIER}`);
  console.log(`  Observed min: ${minMult.toFixed(3)}  max: ${maxMult.toFixed(3)}  avg: ${avgMult.toFixed(3)}`);

  // Buckets
  const overCap = withMult.filter(t => t.ml_risk_multiplier! > ML_MAX_RISK_MULTIPLIER + 0.001);
  const atCap = withMult.filter(t => Math.abs(t.ml_risk_multiplier! - ML_MAX_RISK_MULTIPLIER) < 0.001);
  const above15 = withMult.filter(t => t.ml_risk_multiplier! > 1.5 + 0.001);
  const above18 = withMult.filter(t => t.ml_risk_multiplier! > 1.8 + 0.001);

  console.log(`  Trades > cap (${ML_MAX_RISK_MULTIPLIER}):  ${overCap.length} ${overCap.length > 0 ? '❌ should be 0' : '✓'}`);
  console.log(`  Trades at cap (${ML_MAX_RISK_MULTIPLIER}): ${atCap.length} (high-confidence)`);
  console.log(`  Trades > 1.5 (pre-change cap): ${above15.length} ${above15.length > 0 ? '✓ cap 2.0 active' : '(none yet)'}`);
  console.log(`  Trades > 1.8: ${above18.length}`);

  // Verify formula: ml_risk_multiplier ≈ min(ml_probability / threshold, CAP)
  console.log('\n  → Formula consistency (min(p/threshold, CAP)):');
  let mismatches = 0;
  for (const t of withMult) {
    if (t.ml_probability == null) continue;
    const threshold = t.side === 'long' ? ML_THRESHOLD_LONG : ML_THRESHOLD_SHORT;
    const expected = Math.min(t.ml_probability / threshold, ML_MAX_RISK_MULTIPLIER);
    const actual = t.ml_risk_multiplier!;
    const diff = Math.abs(expected - actual);
    if (diff > 0.01) {
      mismatches++;
      if (mismatches <= 3) {
        console.log(`    ❌ Trade ${t.id} (${t.side}): p=${fmt(t.ml_probability, 3)}, expected mult=${fmt(expected, 3)}, got ${fmt(actual, 3)}`);
      }
    }
  }
  if (mismatches === 0) {
    console.log(`    ✓ All ${withMult.length} multipliers match the formula (within 0.01 tolerance)`);
  } else {
    console.log(`    ❌ ${mismatches} mismatches (formula: min(p/threshold, ${ML_MAX_RISK_MULTIPLIER}))`);
    console.log('       Note: trades from before the cap change may use the old 1.5 cap — check timestamps.');
  }
}

function auditMLVersions(trades: Trade[]): void {
  header('4. ML MODEL VERSION CONSISTENCY');
  const versions = new Map<string, number>();
  for (const t of trades) {
    const v = t.ml_model_version ?? '(null)';
    versions.set(v, (versions.get(v) ?? 0) + 1);
  }
  for (const [v, n] of versions) {
    console.log(`  ${v}: ${n} trades`);
  }
  if (versions.size > 1 && !versions.has('(null)')) {
    console.log(`  ⚠️  Multiple model versions — confirm this is expected (retraining history)`);
  }
}

function auditTradeConsistency(trades: Trade[]): void {
  header('5. TRADE RECORD CONSISTENCY');
  let issues = 0;
  const closed = trades.filter(t => t.status === 'closed');

  // Check: closed trades should have exit_price, exit_time, pnl_pct
  for (const t of closed) {
    if (t.exit_price == null || t.exit_time == null) {
      console.log(`  ❌ Trade ${t.id}: status=closed but missing exit_price/exit_time`);
      issues++;
    }
    if (t.pnl_pct == null) {
      console.log(`  ❌ Trade ${t.id}: status=closed but missing pnl_pct`);
      issues++;
    }
  }

  // NEW Phase 1 fix: closed trades from emergency closes should have fee_exit
  const emergencyClose = closed.filter(t =>
    t.exit_type === 'market_sl_failed' || t.exit_type === 'market_timeout',
  );
  console.log(`  Emergency closes (timeout / sl_failed): ${emergencyClose.length}`);
  const missingFee = emergencyClose.filter(t => t.fee_exit == null);
  if (missingFee.length > 0) {
    console.log(`  ❌ ${missingFee.length} emergency closes missing fee_exit — Phase 1 fix may not be active yet`);
    console.log(`     (these may be pre-fix trades; check if any are AFTER ~2026-04-16)`);
    for (const t of missingFee.slice(0, 3)) {
      console.log(`       id=${t.id} type=${t.exit_type} time=${fmtDate(t.exit_time)}`);
    }
    issues++;
  } else if (emergencyClose.length > 0) {
    console.log(`  ✓ All emergency closes record fee_exit correctly`);
  }

  // Check: LONG uses ATR, SHORT uses fixed % for SL/TP — verify geometry
  console.log('\n  → SL/TP geometry sanity (check first 5 of each side):');
  for (const side of ['long', 'short'] as const) {
    const sameSide = trades.filter(t => t.side === side).slice(0, 5);
    for (const t of sameSide) {
      const slDistPct = Math.abs((t.sl_price - t.entry_price) / t.entry_price * 100);
      const tpDistPct = Math.abs((t.tp_price - t.entry_price) / t.entry_price * 100);
      console.log(`    [${side}] id=${t.id}  SL dist=${slDistPct.toFixed(2)}%  TP dist=${tpDistPct.toFixed(2)}%`);
    }
  }

  // Check: stale pending trades (>1 hour old with status pending)
  const now = Date.now();
  const stalePending = trades.filter(t => {
    if (t.status !== 'pending') return false;
    const age = (now - new Date(t.created_at).getTime()) / 3_600_000;
    return age > 1;
  });
  if (stalePending.length > 0) {
    console.log(`\n  ❌ ${stalePending.length} stale pending trades (> 1h old)`);
    for (const t of stalePending) {
      const age = (now - new Date(t.created_at).getTime()) / 3_600_000;
      console.log(`       id=${t.id} side=${t.side} age=${age.toFixed(1)}h status=pending`);
    }
    issues++;
  }

  // Check: multiple open trades per side (should be max 1)
  for (const side of ['long', 'short'] as const) {
    const openSide = trades.filter(t => t.status === 'open' && t.side === side);
    if (openSide.length > 1) {
      console.log(`  ❌ ${openSide.length} open ${side.toUpperCase()} trades — should be max 1!`);
      for (const t of openSide) {
        console.log(`       id=${t.id} entry=${fmtDate(t.entry_time)}`);
      }
      issues++;
    }
  }

  if (issues === 0) console.log(`\n  ✓ No consistency issues found in trade records`);
}

async function auditEvents(): Promise<EventLog[]> {
  header('6. EVENT LOG (last 24h + anomalies)');
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data, error } = await supabase
    .from('event_log')
    .select('*')
    .gt('created_at', since)
    .neq('event', 'loop_completed')
    .neq('event', 'position_checked')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const events = (data ?? []) as EventLog[];
  console.log(`  Total events in last 24h (excluding loop_completed / position_checked): ${events.length}`);

  // Group by event type
  const byType = new Map<string, number>();
  for (const e of events) {
    byType.set(e.event, (byType.get(e.event) ?? 0) + 1);
  }
  console.log('\n  → By event type:');
  const sorted = [...byType.entries()].sort((a, b) => b[1] - a[1]);
  for (const [type, n] of sorted) {
    console.log(`    ${type.padEnd(32)} ${n}`);
  }

  // Flag anomalies
  console.log('\n  → Anomalies:');
  const errors = events.filter(e => e.event.endsWith('_error') || e.event === 'sl_failed');
  if (errors.length > 0) {
    console.log(`    ⚠️  ${errors.length} error events in last 24h:`);
    for (const e of errors.slice(0, 5)) {
      console.log(`       [${fmtDate(e.created_at)}] ${e.event}  meta=${JSON.stringify(e.details)?.substring(0, 80)}`);
    }
  }
  const slReplaced = events.filter(e => e.event === 'sl_replaced' || e.event === 'tp_replaced');
  if (slReplaced.length > 0) {
    console.log(`    ⚠️  ${slReplaced.length} SL/TP re-placements (expected 0 unless exchange had hiccups)`);
  }
  if (errors.length === 0 && slReplaced.length === 0) {
    console.log(`    ✓ No error or re-placement events in last 24h`);
  }

  return events;
}

async function auditMLStats(trades: Trade[], events: EventLog[]): Promise<void> {
  header('7. ML DECISION STATS (last 24h)');

  const mlAccepted = events.filter(e => e.event === 'ml_accepted');
  const mlRejected = events.filter(e => e.event === 'ml_rejected');
  const totalMlDecisions = mlAccepted.length + mlRejected.length;

  console.log(`  ML decisions in last 24h:  ${totalMlDecisions}`);
  console.log(`    accepted: ${mlAccepted.length}`);
  console.log(`    rejected: ${mlRejected.length}`);

  if (totalMlDecisions > 0) {
    const acceptRate = (mlAccepted.length / totalMlDecisions) * 100;
    console.log(`    accept rate: ${acceptRate.toFixed(1)}%`);
    if (acceptRate < 5) console.log(`    ⚠️  very low accept rate — check daily_rsi / thresholds`);
    if (acceptRate > 80) console.log(`    ⚠️  very high accept rate — model may be too permissive`);
  }

  // Rejection reasons breakdown
  const reasons = new Map<string, number>();
  for (const e of mlRejected) {
    const r = ((e as { details: { reason?: string } | null }).details)?.reason ?? 'unknown';
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  if (reasons.size > 0) {
    console.log('\n  → Rejection reasons:');
    for (const [r, n] of reasons) {
      console.log(`    ${r.padEnd(28)} ${n}`);
    }
  }

  // Recent WR / PF of closed trades
  const closedRecent = trades.filter(t => t.status === 'closed' && t.pnl_pct != null).slice(0, 30);
  if (closedRecent.length > 0) {
    const wins = closedRecent.filter(t => t.pnl_pct! > 0);
    const wr = (wins.length / closedRecent.length) * 100;
    const gw = wins.reduce((s, t) => s + t.pnl_pct!, 0);
    const gl = -closedRecent.filter(t => t.pnl_pct! <= 0).reduce((s, t) => s + t.pnl_pct!, 0);
    const pf = gl > 0 ? gw / gl : Infinity;
    console.log(`\n  → Last ${closedRecent.length} closed trades: WR=${wr.toFixed(1)}%  PF=${pf.toFixed(2)}  totalPnL=${(gw - gl).toFixed(2)}%`);
  }
}

// ─── Main ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log.info('Starting live-state audit');
  console.log('\n🔍 Auditing live Supabase state after cap 2.0 deploy...');

  try {
    await auditBotState();
    const trades = await auditTrades();
    auditMLMultiplier(trades);
    auditMLVersions(trades);
    auditTradeConsistency(trades);
    const events = await auditEvents();
    await auditMLStats(trades, events);

    console.log('\n' + '═'.repeat(90));
    console.log('Audit complete. Review sections marked ❌ or ⚠️ above.');
    console.log('═'.repeat(90));
  } catch (error) {
    log.error({ error: (error as Error).message }, 'Audit failed');
    console.error('\n❌ Audit failed:', (error as Error).message);
    process.exit(1);
  }
}

main().then(() => process.exit(0));

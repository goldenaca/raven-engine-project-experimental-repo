import { supabase, withDbRetry } from './client';
import { Trade, TradeInsert, EngineType } from '../types';
import { createChildLogger } from '../utils/logger';
import { nowISO } from '../utils/time';

const log = createChildLogger('db:trades');

/**
 * Insert a new trade. STRICT: throws on permanent failure. The caller is
 * usually inside an engine entry path; throwing lets the caller decide to
 * abort the entry (not just the DB call) cleanly.
 */
export async function insertTrade(trade: TradeInsert): Promise<Trade> {
  return withDbRetry(async () => {
    const { data, error } = await supabase
      .from('trades')
      .insert(trade)
      .select()
      .single();
    if (error) throw new Error(`insertTrade: ${error.message}`);
    return data as Trade;
  }, 'insertTrade');
}

/**
 * Update an existing trade. STRICT: throws on permanent failure. Critical
 * because updates carry order IDs (sl_order_id, tp_order_id, entry_order_id)
 * and status transitions (pending → open → closed). A swallowed failure
 * leaves DB and exchange out of sync → duplicate orders, orphaned positions.
 */
export async function updateTrade(
  id: number,
  updates: Partial<Trade>,
): Promise<void> {
  await withDbRetry(async () => {
    const { error } = await supabase
      .from('trades')
      .update(updates)
      .eq('id', id);
    if (error) throw new Error(`updateTrade(${id}): ${error.message}`);
  }, `updateTrade(${id})`);
}

/**
 * Close a trade. STRICT: throws on permanent failure. If this fails, the
 * trade stays 'open' in DB but the position is closed on the exchange,
 * which would trigger duplicate close attempts on the next cycle. The
 * caller should treat a throw as "retry on next cycle" (position-manager
 * has logic to detect closed-on-exchange trades and reconcile).
 */
export async function closeTrade(
  id: number,
  exitPrice: number,
  exitReason: string,
  pnlPct: number,
  exitType: string,
  feeExit?: number,
): Promise<void> {
  await withDbRetry(async () => {
    const { error } = await supabase
      .from('trades')
      .update({
        exit_price: exitPrice,
        exit_time: nowISO(),
        exit_reason: exitReason,
        exit_type: exitType,
        pnl_pct: pnlPct,
        fee_exit: feeExit ?? null,
        status: 'closed',
      })
      .eq('id', id);
    if (error) throw new Error(`closeTrade(${id}): ${error.message}`);
  }, `closeTrade(${id})`);
}

// ─── Reads (LENIENT: return null/[] on failure — stale reads recover next cycle) ───

export async function getOpenTrade(side: EngineType): Promise<Trade | null> {
  try {
    return await withDbRetry(async () => {
      const { data, error } = await supabase
        .from('trades')
        .select('*')
        .eq('side', side)
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as Trade | null) ?? null;
    }, `getOpenTrade(${side})`);
  } catch (e) {
    log.error({ side, error: (e as Error).message }, 'getOpenTrade failed permanently — returning null');
    return null;
  }
}

export async function getPendingTrade(side: EngineType): Promise<Trade | null> {
  try {
    return await withDbRetry(async () => {
      const { data, error } = await supabase
        .from('trades')
        .select('*')
        .eq('side', side)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as Trade | null) ?? null;
    }, `getPendingTrade(${side})`);
  } catch (e) {
    log.error({ side, error: (e as Error).message }, 'getPendingTrade failed permanently — returning null');
    return null;
  }
}

export async function getRecentTrades(limit: number = 20): Promise<Trade[]> {
  try {
    return await withDbRetry(async () => {
      const { data, error } = await supabase
        .from('trades')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return (data ?? []) as Trade[];
    }, 'getRecentTrades');
  } catch (e) {
    log.error({ error: (e as Error).message }, 'getRecentTrades failed permanently — returning []');
    return [];
  }
}

/**
 * Find trades that were insert()'d but whose entry order never got linked
 * (entry_order_id IS NULL) and have been waiting > olderThanMs. Used at boot
 * to reconcile crashes between insertTrade and updateTrade(entry_order_id).
 *
 * STRICT (throws) — the reconciliation path should not silently skip if DB is
 * down. Better to fail loud at boot than proceed with an inconsistent state.
 */
export async function findOrphanedPendingTrades(olderThanMs: number = 5 * 60_000): Promise<Trade[]> {
  const cutoff = new Date(Date.now() - olderThanMs).toISOString();
  return withDbRetry(async () => {
    const { data, error } = await supabase
      .from('trades')
      .select('*')
      .eq('status', 'pending')
      .is('entry_order_id', null)
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true });
    if (error) throw new Error(`findOrphanedPendingTrades: ${error.message}`);
    return (data ?? []) as Trade[];
  }, 'findOrphanedPendingTrades');
}

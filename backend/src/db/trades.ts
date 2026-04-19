import { supabase } from './client';
import { Trade, TradeInsert, EngineType } from '../types';
import { createChildLogger } from '../utils/logger';
import { nowISO } from '../utils/time';

const log = createChildLogger('db:trades');

export async function insertTrade(trade: TradeInsert): Promise<Trade> {
  const { data, error } = await supabase
    .from('trades')
    .insert(trade)
    .select()
    .single();

  if (error) {
    log.error({ trade, error }, 'Failed to insert trade');
    throw new Error(`Failed to insert trade: ${error.message}`);
  }

  return data as Trade;
}

export async function updateTrade(
  id: number,
  updates: Partial<Trade>,
): Promise<void> {
  const { error } = await supabase
    .from('trades')
    .update(updates)
    .eq('id', id);

  if (error) {
    log.error({ id, updates, error }, 'Failed to update trade');
  }
}

export async function closeTrade(
  id: number,
  exitPrice: number,
  exitReason: string,
  pnlPct: number,
  exitType: string,
  feeExit?: number,
): Promise<void> {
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

  if (error) {
    log.error({ id, exitReason, error }, 'Failed to close trade');
  }
}

export async function getOpenTrade(side: EngineType): Promise<Trade | null> {
  const { data, error } = await supabase
    .from('trades')
    .select('*')
    .eq('side', side)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    log.error({ side, error }, 'Failed to get open trade');
    return null;
  }

  return data as Trade | null;
}

export async function getPendingTrade(side: EngineType): Promise<Trade | null> {
  const { data, error } = await supabase
    .from('trades')
    .select('*')
    .eq('side', side)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    log.error({ side, error }, 'Failed to get pending trade');
    return null;
  }

  return data as Trade | null;
}

export async function getRecentTrades(limit: number = 20): Promise<Trade[]> {
  const { data, error } = await supabase
    .from('trades')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    log.error({ error }, 'Failed to get recent trades');
    return [];
  }

  return (data ?? []) as Trade[];
}

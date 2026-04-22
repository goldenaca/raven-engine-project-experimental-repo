import { supabase, withDbRetry } from './client';
import { BotStateKey } from '../types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('db:state');

/**
 * Read state. LENIENT by design: returns '' on permanent failure rather than
 * throwing, because a stale read is recoverable on the next cycle (engines
 * re-check every 5 min). A throw here would cascade into loop_step_failed
 * and lose the current cycle for no benefit.
 */
export async function getState(key: BotStateKey): Promise<string> {
  try {
    return await withDbRetry(async () => {
      const { data, error } = await supabase
        .from('bot_state')
        .select('value')
        .eq('key', key)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.value ?? '';
    }, `getState(${key})`);
  } catch (e) {
    log.error({ key, error: (e as Error).message }, 'getState failed permanently — returning empty');
    return '';
  }
}

/**
 * Write state. STRICT: throws on permanent failure. Consumers rely on state
 * writes being durable (cooldown flags, consumed markers, pending_limit IDs);
 * a silently-swallowed write can cause double-trades or orphaned pending
 * orders. The caller (usually within the loop's step() wrapper) will log
 * loop_step_failed and skip the step, which is safer than proceeding with
 * an inconsistent DB.
 */
export async function setState(key: BotStateKey, value: string): Promise<void> {
  await withDbRetry(async () => {
    const { error } = await supabase
      .from('bot_state')
      .upsert({ key, value, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
  }, `setState(${key})`);
}

export async function getFlag(key: BotStateKey): Promise<boolean> {
  const value = await getState(key);
  return value === 'true';
}

export async function setFlag(key: BotStateKey, value: boolean): Promise<void> {
  await setState(key, String(value));
}

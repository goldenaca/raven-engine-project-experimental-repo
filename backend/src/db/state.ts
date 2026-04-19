import { supabase } from './client';
import { BotStateKey } from '../types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('db:state');

const MAX_RETRIES = 2;

export async function getState(key: BotStateKey): Promise<string> {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const { data, error } = await supabase
      .from('bot_state')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (error) {
      const isNetworkError = error.message?.includes('fetch failed');
      if (isNetworkError && attempt < MAX_RETRIES) {
        log.warn({ key, attempt }, 'DB network error, retrying');
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      log.error({ key, error }, 'Failed to get state');
      return '';
    }

    return data?.value ?? '';
  }

  return '';
}

export async function setState(key: BotStateKey, value: string): Promise<void> {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const { error } = await supabase
      .from('bot_state')
      .upsert({ key, value, updated_at: new Date().toISOString() });

    if (error) {
      const isNetworkError = error.message?.includes('fetch failed');
      if (isNetworkError && attempt < MAX_RETRIES) {
        log.warn({ key, attempt }, 'DB network error, retrying');
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      log.error({ key, value, error }, 'Failed to set state');
    }
    return;
  }
}

export async function getFlag(key: BotStateKey): Promise<boolean> {
  const value = await getState(key);
  return value === 'true';
}

export async function setFlag(key: BotStateKey, value: boolean): Promise<void> {
  await setState(key, String(value));
}

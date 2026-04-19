import { getState } from '../db/state';
import { EngineType } from '../types';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('risk:guard');

export async function canTrade(engine: EngineType): Promise<boolean> {
  const globalPause = await getState('bot_paused_until');
  if (globalPause && new Date(globalPause) > new Date()) {
    log.debug({ engine, pausedUntil: globalPause }, 'Bot is globally paused');
    return false;
  }

  const cooldownKey = engine === 'long' ? 'cooldown_until_long' : 'cooldown_until_short';
  const cooldownUntil = await getState(cooldownKey);
  if (cooldownUntil && new Date(cooldownUntil) > new Date()) {
    log.debug({ engine, cooldownUntil }, 'Engine in cooldown');
    return false;
  }

  return true;
}

import { getFlag, setFlag } from '../db/state';
import { EngineType } from '../types';

export async function isConsumed(engine: EngineType): Promise<boolean> {
  const key = engine === 'long' ? 'long_consumed' : 'short_consumed';
  return getFlag(key);
}

export async function setConsumed(engine: EngineType, value: boolean): Promise<void> {
  const key = engine === 'long' ? 'long_consumed' : 'short_consumed';
  await setFlag(key, value);
}

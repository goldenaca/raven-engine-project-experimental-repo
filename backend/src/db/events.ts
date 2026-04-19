import { supabase } from './client';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('db:events');

export async function logEvent(
  event: string,
  engine: string | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await supabase
    .from('event_log')
    .insert({ event, engine, details });

  if (error) {
    log.error({ event, engine, error }, 'Failed to log event');
  }
}

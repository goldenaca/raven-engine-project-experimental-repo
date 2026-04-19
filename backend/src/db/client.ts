import { createChildLogger } from '../utils/logger';

export { supabase } from '../config/supabase';

const log = createChildLogger('db:client');

const DB_RETRY_ATTEMPTS = 2;
const DB_RETRY_DELAY_MS = 500;

export async function withDbRetry<T>(
  operation: () => Promise<T>,
  label: string,
): Promise<T> {
  for (let attempt = 1; attempt <= DB_RETRY_ATTEMPTS; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === DB_RETRY_ATTEMPTS) throw error;
      log.warn({ attempt, label, error: (error as Error).message }, 'DB call failed, retrying');
      await new Promise((r) => setTimeout(r, DB_RETRY_DELAY_MS));
    }
  }
  throw new Error(`Unreachable: ${label}`);
}

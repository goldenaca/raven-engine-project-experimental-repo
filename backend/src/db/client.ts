import { createChildLogger } from '../utils/logger';

export { supabase } from '../config/supabase';

const log = createChildLogger('db:client');

// Exponential backoff: 500ms, 1s, 2s, 4s. 4 attempts give ~7.5s total retry
// window — enough to survive a typical Supabase network blip without
// retrying so long that the mainLoop's 5-min cycle is blocked.
const DB_RETRY_DELAYS_MS = [500, 1000, 2000, 4000];
const DB_RETRY_ATTEMPTS = DB_RETRY_DELAYS_MS.length;

/**
 * Wraps a DB operation with exponential-backoff retry. Throws the last error
 * after all attempts fail. Callers can treat a thrown error as "this write did
 * NOT happen" and either propagate (the loop's step() helper will catch it and
 * log loop_step_failed) or handle locally.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  label: string,
): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < DB_RETRY_ATTEMPTS; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error as Error;
      if (attempt === DB_RETRY_ATTEMPTS - 1) break;
      log.warn({ attempt: attempt + 1, label, error: lastError.message }, 'DB call failed, retrying');
      await new Promise((r) => setTimeout(r, DB_RETRY_DELAYS_MS[attempt]));
    }
  }
  log.error({ label, error: lastError?.message }, 'DB call failed after all retries');
  throw lastError ?? new Error(`DB call '${label}' failed with no captured error`);
}

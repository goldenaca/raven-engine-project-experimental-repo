/**
 * Startup validation: verify the bot's external dependencies are reachable
 * and the loaded model is sane BEFORE starting the scheduler. Fail loud at
 * boot instead of discovering issues 5 minutes into the first mainLoop.
 *
 * Checks:
 *   1. Supabase reachable — a trivial read on bot_state
 *   2. Binance reachable — fetchTime (cheap, no auth body) + clock-drift check
 *   3. Model loaded with correct shape — version string present
 *
 * Any failure throws; index.ts catches and keeps the scheduler disabled
 * while leaving the API up for diagnostics.
 */
import { supabase } from '../db/client';
import { getExchange } from '../exchange/client';
import { getModelVersion } from '../ml/model-loader';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('startup:validators');

const CLOCK_DRIFT_TOLERANCE_MS = 60_000;  // 1 min — generous but catches misconfigured servers

async function validateDb(): Promise<void> {
  const { error } = await supabase.from('bot_state').select('key').limit(1);
  if (error) {
    throw new Error(`DB validation failed: ${error.message}`);
  }
  log.info('DB validation passed');
}

async function validateExchange(): Promise<void> {
  const exchange = getExchange();
  const serverTime = await exchange.fetchTime();
  if (!serverTime || typeof serverTime !== 'number') {
    throw new Error(`Exchange validation failed: fetchTime returned ${serverTime}`);
  }
  const drift = Math.abs(Date.now() - serverTime);
  if (drift > CLOCK_DRIFT_TOLERANCE_MS) {
    throw new Error(
      `Exchange clock drift too large: ${drift}ms > ${CLOCK_DRIFT_TOLERANCE_MS}ms. ` +
        `Local=${new Date(Date.now()).toISOString()} vs Binance=${new Date(serverTime).toISOString()}. ` +
        `Signed requests will fail with recvWindow errors.`,
    );
  }
  log.info({ driftMs: drift, serverTime: new Date(serverTime).toISOString() }, 'Exchange validation passed');
}

function validateModel(): void {
  // model-loader validates shape at import time; this just confirms the module
  // loaded and exposes a non-empty version string.
  const version = getModelVersion();
  if (!version || typeof version !== 'string') {
    throw new Error(`Model validation failed: version=${version}`);
  }
  log.info({ version }, 'Model validation passed');
}

export async function validateStartup(): Promise<void> {
  log.info('Running startup validations...');
  await validateDb();
  await validateExchange();
  validateModel();
  log.info('All startup validations PASSED');
}

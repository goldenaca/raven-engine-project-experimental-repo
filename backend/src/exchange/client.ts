import ccxt, { Exchange } from 'ccxt';
import { config } from '../config';
import { SYMBOL } from '../constants';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('exchange:client');

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1_000;

let exchangeInstance: Exchange | null = null;

export function getExchange(): Exchange {
  if (exchangeInstance) return exchangeInstance;

  exchangeInstance = new ccxt.binance({
    apiKey: config.exchange.apiKey,
    secret: config.exchange.secret,
    options: { defaultType: 'future' },
  });

  if (config.testnet) {
    // Binance deprecated the legacy futures testnet (setSandboxMode).
    // The new system is "Demo Trading" via demo-fapi.binance.com — CCXT 4.5.6+
    // exposes enableDemoTrading() which routes private+public calls correctly.
    exchangeInstance.enableDemoTrading(true);
    log.info('Exchange initialized in DEMO TRADING mode (demo-fapi.binance.com)');
  } else {
    log.info('Exchange initialized in PRODUCTION mode');
  }

  // NOTE: Hedge mode (1 LONG + 1 SHORT simultaneous) must be enabled on the
  // Binance account itself, not via CCXT options. Use the demo/production UI
  // (Settings → Position Mode → Hedge Mode) or the API:
  //   exchange.fapiPrivatePostPositionSideDual({ dualSidePosition: 'true' })
  // All orders in this codebase pass `positionSide: 'LONG'|'SHORT'` which only
  // works in hedge mode.

  return exchangeInstance;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  label: string,
): Promise<T> {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const isLastAttempt = attempt === MAX_RETRIES;
      log.warn(
        { attempt, label, error: (error as Error).message },
        isLastAttempt ? 'All retries exhausted' : 'Retrying after error',
      );
      if (isLastAttempt) throw error;
      const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error(`Unreachable: ${label}`);
}

export { SYMBOL };

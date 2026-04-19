import { getExchange, withRetry } from './client';

export async function fetchBalance(): Promise<number> {
  const exchange = getExchange();

  const balance = await withRetry(
    () => exchange.fetchBalance(),
    'fetchBalance',
  );

  const free = balance.free as unknown as Record<string, number> | undefined;
  return free?.['USDT'] ?? 0;
}

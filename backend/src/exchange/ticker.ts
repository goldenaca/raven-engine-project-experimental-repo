import { getExchange, withRetry } from './client';

export async function fetchBalance(): Promise<number> {
  const exchange = getExchange();

  const balance = await withRetry(
    () => exchange.fetchBalance(),
    'fetchBalance',
  );

  const free = balance.free as unknown as Record<string, number> | undefined;
  if (!free || typeof free !== 'object') {
    throw new Error(`fetchBalance: invalid response shape (free=${JSON.stringify(free)})`);
  }
  const usdt = free['USDT'];
  // USDT may be undefined (never deposited) — treat as 0. But NaN/Infinity is a broken API response.
  if (usdt !== undefined && !Number.isFinite(usdt)) {
    throw new Error(`fetchBalance: USDT is not a finite number: ${usdt}`);
  }
  return usdt ?? 0;
}

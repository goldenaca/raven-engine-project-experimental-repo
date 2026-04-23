/**
 * Integration smoke test against a real Binance exchange (demo/testnet).
 *
 * Most of our exchange tests mock CCXT. This one actually hits the network
 * to verify the wrapper's happy path — useful to catch CCXT version bumps
 * that change response shapes, network/TLS issues, or credential problems.
 *
 * Skipped automatically if BINANCE_API_KEY / BINANCE_SECRET are not set,
 * so CI and local dev without credentials don't fail.
 *
 * Run manually with:
 *   cd backend && BINANCE_API_KEY=... BINANCE_SECRET=... TESTNET=true \
 *     npx vitest run tests/exchange-integration.test.ts
 */
import { describe, it, expect } from 'vitest';

const hasCredentials =
  !!process.env.BINANCE_API_KEY && !!process.env.BINANCE_SECRET;

const run = hasCredentials ? describe : describe.skip;

run('exchange integration (BINANCE_API_KEY required; defaults to demo)', () => {
  it('fetchTime is within 60s of local clock', async () => {
    const { getExchange } = await import('../src/exchange/client');
    const exchange = getExchange();
    const t = await exchange.fetchTime();
    expect(typeof t).toBe('number');
    expect(Math.abs(Date.now() - t)).toBeLessThan(60_000);
  });

  it('fetchBalance returns a valid USDT number (or 0 if account empty)', async () => {
    const { fetchBalance } = await import('../src/exchange/ticker');
    const usdt = await fetchBalance();
    expect(typeof usdt).toBe('number');
    expect(Number.isFinite(usdt)).toBe(true);
    expect(usdt).toBeGreaterThanOrEqual(0);
  });

  it('fetchOHLCV returns 10 candles with correct OHLCV shape', async () => {
    const { fetchHourlyCandles } = await import('../src/candles/fetcher');
    const candles = await fetchHourlyCandles(10);
    expect(candles.length).toBeGreaterThanOrEqual(9);  // allow 1 short from Binance edge
    for (const c of candles) {
      expect(typeof c.timestamp).toBe('number');
      expect(typeof c.open).toBe('number');
      expect(typeof c.high).toBe('number');
      expect(typeof c.low).toBe('number');
      expect(typeof c.close).toBe('number');
      expect(typeof c.volume).toBe('number');
      expect(c.high).toBeGreaterThanOrEqual(c.low);
    }
  });
});

// Sanity: if credentials aren't set, verify the test file still loaded
// correctly (the describe.skip shouldn't fail the suite).
if (!hasCredentials) {
  describe('exchange integration — skipped', () => {
    it('is skipped because BINANCE_API_KEY / BINANCE_SECRET are not set', () => {
      expect(hasCredentials).toBe(false);
    });
  });
}

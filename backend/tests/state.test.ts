import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock supabase client so we can control its responses
const upsert = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();
const from = vi.fn(() => ({ upsert, select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })) }));

vi.mock('../src/config/supabase', () => ({
  supabase: { from },
}));

// Silence logger
vi.mock('../src/utils/logger', () => ({
  createChildLogger: () => ({
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(),
  }),
}));

describe('db/state — setState retry + throw semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('succeeds on first attempt when supabase returns no error', async () => {
    upsert.mockResolvedValueOnce({ error: null });
    const { setState } = await import('../src/db/state');
    await expect(setState('daily_rsi', '55')).resolves.toBeUndefined();
    expect(upsert).toHaveBeenCalledOnce();
  });

  it('retries up to 4 times on network error, then throws', async () => {
    upsert.mockResolvedValue({ error: { message: 'fetch failed' } });
    const { setState } = await import('../src/db/state');
    await expect(setState('daily_rsi', '55')).rejects.toThrow(/fetch failed/);
    expect(upsert).toHaveBeenCalledTimes(4);
  }, 20_000);  // real timers: 500+1000+2000+4000 = 7.5s backoff

  it('recovers on retry #3 if that attempt succeeds', async () => {
    upsert
      .mockResolvedValueOnce({ error: { message: 'fetch failed' } })
      .mockResolvedValueOnce({ error: { message: 'fetch failed' } })
      .mockResolvedValueOnce({ error: null });
    const { setState } = await import('../src/db/state');
    await expect(setState('daily_rsi', '55')).resolves.toBeUndefined();
    expect(upsert).toHaveBeenCalledTimes(3);
  }, 10_000);  // 500+1000 = 1.5s of backoff before success
});

describe('db/state — getState remains LENIENT (returns empty string on failure)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty string after all retries fail (does not throw)', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'fetch failed' } });
    const { getState } = await import('../src/db/state');
    await expect(getState('daily_rsi')).resolves.toBe('');
  }, 20_000);
});

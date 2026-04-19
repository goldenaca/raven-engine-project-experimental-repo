import { describe, it, expect, vi, beforeEach } from 'vitest';
import { canTrade } from '../src/risk/guard';

vi.mock('../src/db/state', () => ({
  getState: vi.fn(),
}));

import { getState } from '../src/db/state';

const mockGetState = vi.mocked(getState);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('canTrade', () => {
  it('returns true when no pause and no cooldown', async () => {
    mockGetState.mockResolvedValue('');
    expect(await canTrade('long')).toBe(true);
  });

  it('returns false when globally paused', async () => {
    const futureDate = new Date(Date.now() + 3_600_000).toISOString();
    mockGetState.mockImplementation(async (key) => {
      if (key === 'bot_paused_until') return futureDate;
      return '';
    });
    expect(await canTrade('long')).toBe(false);
    expect(await canTrade('short')).toBe(false);
  });

  it('returns false when engine-specific cooldown active', async () => {
    const futureDate = new Date(Date.now() + 3_600_000).toISOString();
    mockGetState.mockImplementation(async (key) => {
      if (key === 'bot_paused_until') return '';
      if (key === 'cooldown_until_long') return futureDate;
      if (key === 'cooldown_until_short') return '';
      return '';
    });
    expect(await canTrade('long')).toBe(false);
    expect(await canTrade('short')).toBe(true);
  });

  it('returns true when cooldown expired', async () => {
    const pastDate = new Date(Date.now() - 3_600_000).toISOString();
    mockGetState.mockImplementation(async (key) => {
      if (key === 'bot_paused_until') return '';
      if (key === 'cooldown_until_long') return pastDate;
      return '';
    });
    expect(await canTrade('long')).toBe(true);
  });

  it('per-engine cooldown only blocks that engine', async () => {
    const futureDate = new Date(Date.now() + 3_600_000).toISOString();
    mockGetState.mockImplementation(async (key) => {
      if (key === 'bot_paused_until') return '';
      if (key === 'cooldown_until_short') return futureDate;
      if (key === 'cooldown_until_long') return '';
      return '';
    });
    expect(await canTrade('long')).toBe(true);
    expect(await canTrade('short')).toBe(false);
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isConsumed, setConsumed } from '../src/engine/anti-repeat';

vi.mock('../src/db/state', () => ({
  getFlag: vi.fn(),
  setFlag: vi.fn(),
}));

import { getFlag, setFlag } from '../src/db/state';

const mockGetFlag = vi.mocked(getFlag);
const mockSetFlag = vi.mocked(setFlag);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isConsumed', () => {
  it('reads long_consumed for long engine', async () => {
    mockGetFlag.mockResolvedValue(true);
    const result = await isConsumed('long');
    expect(mockGetFlag).toHaveBeenCalledWith('long_consumed');
    expect(result).toBe(true);
  });

  it('reads short_consumed for short engine', async () => {
    mockGetFlag.mockResolvedValue(false);
    const result = await isConsumed('short');
    expect(mockGetFlag).toHaveBeenCalledWith('short_consumed');
    expect(result).toBe(false);
  });
});

describe('setConsumed', () => {
  it('sets long_consumed flag', async () => {
    await setConsumed('long', true);
    expect(mockSetFlag).toHaveBeenCalledWith('long_consumed', true);
  });

  it('sets short_consumed flag', async () => {
    await setConsumed('short', false);
    expect(mockSetFlag).toHaveBeenCalledWith('short_consumed', false);
  });
});

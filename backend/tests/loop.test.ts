import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock config: force PROD=true so mainLoop actually runs
vi.mock('../src/config', () => ({
  config: {
    prod: true,
    testnet: true,
    port: 3001,
    supabase: { url: '', serviceKey: '' },
    exchange: { apiKey: '', secret: '' },
    telegram: { botToken: '', chatId: '' },
  },
}));

// Mock logger to silence output during tests
vi.mock('../src/utils/logger', () => ({
  createChildLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  }),
}));

// Mock DB events
const logEvent = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/db/events', () => ({ logEvent }));

// Mock all 5 helpers — controllable per test
const handlePendingLimitOrders = vi.fn();
const manageOpenPositions = vi.fn();
const updateDailyIndicatorsIfNeeded = vi.fn();
const evaluateLongEntry = vi.fn();
const evaluateShortEntry = vi.fn();
vi.mock('../src/engine/loop.helpers', () => ({
  handlePendingLimitOrders,
  manageOpenPositions,
  updateDailyIndicatorsIfNeeded,
  evaluateLongEntry,
  evaluateShortEntry,
}));

describe('mainLoop — error isolation across steps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handlePendingLimitOrders.mockResolvedValue(undefined);
    manageOpenPositions.mockResolvedValue(undefined);
    updateDailyIndicatorsIfNeeded.mockResolvedValue(undefined);
    evaluateLongEntry.mockResolvedValue(undefined);
    evaluateShortEntry.mockResolvedValue(undefined);
  });

  it('happy path: all 5 steps run and loop_completed is logged', async () => {
    const { mainLoop } = await import('../src/engine/loop');
    await mainLoop();
    expect(handlePendingLimitOrders).toHaveBeenCalledOnce();
    expect(manageOpenPositions).toHaveBeenCalledOnce();
    expect(updateDailyIndicatorsIfNeeded).toHaveBeenCalledOnce();
    expect(evaluateLongEntry).toHaveBeenCalledOnce();
    expect(evaluateShortEntry).toHaveBeenCalledOnce();
    expect(logEvent).toHaveBeenCalledWith('loop_completed', null, expect.any(Object));
  });

  it('step 2 (manage_positions) throws → steps 3-5 still run', async () => {
    manageOpenPositions.mockRejectedValueOnce(new Error('simulated network error'));
    const { mainLoop } = await import('../src/engine/loop');
    await mainLoop();

    expect(manageOpenPositions).toHaveBeenCalledOnce();
    expect(updateDailyIndicatorsIfNeeded).toHaveBeenCalledOnce();
    expect(evaluateLongEntry).toHaveBeenCalledOnce();
    expect(evaluateShortEntry).toHaveBeenCalledOnce();

    expect(logEvent).toHaveBeenCalledWith('loop_step_failed', null, expect.objectContaining({
      step: 'manage_positions',
      message: 'simulated network error',
    }));
    expect(logEvent).toHaveBeenCalledWith('loop_completed', null, expect.any(Object));
  });

  it('step 4 (eval_long) throws → step 5 still runs', async () => {
    evaluateLongEntry.mockRejectedValueOnce(new Error('long engine crash'));
    const { mainLoop } = await import('../src/engine/loop');
    await mainLoop();

    expect(evaluateLongEntry).toHaveBeenCalledOnce();
    expect(evaluateShortEntry).toHaveBeenCalledOnce();
    expect(logEvent).toHaveBeenCalledWith('loop_step_failed', null, expect.objectContaining({
      step: 'eval_long',
    }));
  });

  it('multiple steps throw → each is logged, loop completes', async () => {
    handlePendingLimitOrders.mockRejectedValueOnce(new Error('err1'));
    updateDailyIndicatorsIfNeeded.mockRejectedValueOnce(new Error('err2'));
    evaluateShortEntry.mockRejectedValueOnce(new Error('err3'));

    const { mainLoop } = await import('../src/engine/loop');
    await mainLoop();

    const failedCalls = logEvent.mock.calls.filter((c) => c[0] === 'loop_step_failed');
    expect(failedCalls).toHaveLength(3);
    expect(failedCalls.map((c) => c[2].step).sort()).toEqual(['daily_indicators', 'eval_short', 'pending_limits'].sort());
    expect(logEvent).toHaveBeenCalledWith('loop_completed', null, expect.any(Object));
  });

  it('re-entrancy: if isRunning=true, second call is a no-op (no steps execute)', async () => {
    // First call: make step 1 hang
    handlePendingLimitOrders.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 50)),
    );

    const { mainLoop } = await import('../src/engine/loop');
    const p1 = mainLoop();
    // Immediately fire a second call while p1 is still running
    await mainLoop();

    // Second call should have skipped all helpers (isRunning guard)
    expect(manageOpenPositions).not.toHaveBeenCalled();

    // Let first call finish
    await p1;
    expect(handlePendingLimitOrders).toHaveBeenCalledOnce();
    expect(manageOpenPositions).toHaveBeenCalledOnce();
  });
});

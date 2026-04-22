import {
  handlePendingLimitOrders,
  manageOpenPositions,
  updateDailyIndicatorsIfNeeded,
  evaluateLongEntry,
  evaluateShortEntry,
} from "./loop.helpers";
import { logEvent } from "../db/events";
import { config } from "../config";
import { createChildLogger } from "../utils/logger";

const log = createChildLogger("engine:loop");

let isRunning = false;

/**
 * Runs one step of the main loop in isolation. A failure in step N must not
 * prevent steps N+1..5 from running in the same cycle (a network blip in
 * position verification should not skip the daily indicator refresh or the
 * next entry evaluation). Each step's error is logged and recorded to
 * event_log for observability.
 */
async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    const err = e as Error;
    log.error({ step: name, error: err.message, stack: err.stack }, `Loop step '${name}' failed`);
    await logEvent("loop_step_failed", null, {
      step: name,
      message: err.message,
      stack: err.stack?.split("\n").slice(0, 5).join("\n"),
    }).catch(() => {
      /* swallow logEvent errors so we don't loop */
    });
  }
}

export async function mainLoop(): Promise<void> {
  // Hard kill-switch: guarantees no external writes unless PROD=true,
  // independent of whether startScheduler() was called.
  if (!config.prod) {
    log.debug("mainLoop skipped — PROD !== 'true'");
    return;
  }

  if (isRunning) return;
  isRunning = true;

  const start = Date.now();

  try {
    await step("pending_limits", handlePendingLimitOrders);
    await step("manage_positions", manageOpenPositions);
    await step("daily_indicators", updateDailyIndicatorsIfNeeded);
    await step("eval_long", evaluateLongEntry);
    await step("eval_short", evaluateShortEntry);

    const elapsed = Date.now() - start;
    const utcHour = new Date().getUTCHours();
    await logEvent("loop_completed", null, { elapsed, utcHour }).catch(() => {
      /* don't let event log failures bubble up */
    });
    log.info({ elapsed, utcHour }, "Loop completed");
  } finally {
    isRunning = false;
  }
}

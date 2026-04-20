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
    // Step 1: Handle pending limit orders (per engine, independent)
    await handlePendingLimitOrders();

    // Step 2: Manage open positions (SL/TP verification, timeout)
    await manageOpenPositions();

    // Step 3: Update daily indicators (once per day at 00:05 UTC)
    await updateDailyIndicatorsIfNeeded();

    // Step 4: Evaluate LONG entry (every 4H candle close)
    await evaluateLongEntry();

    // Step 5: Evaluate SHORT entry (every 2H candle close)
    await evaluateShortEntry();

    const elapsed = Date.now() - start;
    const utcHour = new Date().getUTCHours();
    await logEvent("loop_completed", null, { elapsed, utcHour });
    log.info({ elapsed, utcHour }, "Loop completed");
  } catch (error) {
    const err = error as Error;
    log.error(error, "Main loop error");
    await logEvent("loop_error", null, {
      message: err.message,
      stack: err.stack?.split("\n").slice(0, 5).join("\n"),
    }).catch(() => {
      /* swallow logEvent errors so we don't loop */
    });
  } finally {
    isRunning = false;
  }
}

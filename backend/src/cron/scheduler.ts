import cron, { ScheduledTask } from "node-cron";
import { mainLoop } from "../engine/loop";
import { CRON_INTERVAL } from "../constants";
import { createChildLogger } from "../utils/logger";

const log = createChildLogger("cron:scheduler");

let task: ScheduledTask | null = null;

export function startScheduler(): void {
  task = cron.schedule(CRON_INTERVAL, async () => {
    log.debug("Cron tick");
    await mainLoop();
  });

  log.info({ interval: CRON_INTERVAL }, "Scheduler started");
}

export function stopScheduler(): void {
  if (task) {
    task.stop();
    task = null;
    log.info("Scheduler stopped");
  }
}

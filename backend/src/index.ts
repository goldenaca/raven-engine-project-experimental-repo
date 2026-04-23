import express from "express";
import { config } from "./config";
import { startScheduler, stopScheduler } from "./cron/scheduler";
import { apiRouter } from "./api/routes";
import { reconcileOrphans } from "./startup/reconcile";
import { validateStartup } from "./startup/validators";
import { createChildLogger } from "./utils/logger";

const log = createChildLogger("server");

// Process-level safety net (audit H2). An unhandled rejection or exception
// is always a bug — surface it loudly and restart (the container's restart
// policy handles recovery). Silent deaths are the worst outcome for a bot
// managing open positions.
process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
  log.fatal({ reason: msg }, "UNHANDLED PROMISE REJECTION — this is a bug");
  // Do NOT exit. The loop's step() wrapper catches per-step errors, and some
  // rejections come from best-effort paths (e.g. Telegram). Keep running but
  // surface loudly so operators notice and patch the leak.
});

process.on("uncaughtException", (err) => {
  log.fatal({ err: err.message, stack: err.stack }, "UNCAUGHT EXCEPTION — exiting");
  // Exit 1 so the container restart policy takes over. Open positions are
  // safer reconciled by reconcileOrphans() + position-manager on the next
  // boot than by a process in unknown state.
  process.exit(1);
});

const app = express();
app.use(express.json());
app.use("/api", apiRouter);

const server = app.listen(config.port, async () => {
  log.info(
    { port: config.port, testnet: config.testnet, prod: config.prod },
    "Server started",
  );
  if (config.prod) {
    try {
      // 1. Validate that DB + exchange + model are healthy BEFORE trading.
      //    Catches misconfigured env / clock drift / stale model at boot,
      //    not 5 minutes into the first mainLoop.
      await validateStartup();

      // 2. Reconcile any half-committed trades from a prior crash. Must run
      //    BEFORE the scheduler so the first evaluation cycle sees a clean
      //    DB (no orphans with null entry_order_id).
      await reconcileOrphans();

      startScheduler();
    } catch (err) {
      log.fatal(
        { err: (err as Error).message, stack: (err as Error).stack },
        "Startup validation or reconciliation failed — scheduler DISABLED. " +
          "API remains up for diagnostics.",
      );
    }
  } else {
    log.warn(
      "PROD !== 'true' — automated loop DISABLED. API is read-only. " +
        "Set PROD=true in env to enable trading actions.",
    );
  }
});

function gracefulShutdown(signal: string): void {
  log.info({ signal }, "Graceful shutdown initiated");
  stopScheduler();
  server.close(() => {
    log.info("Server closed");
    process.exit(0);
  });
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

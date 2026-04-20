import express from "express";
import { config } from "./config";
import { startScheduler, stopScheduler } from "./cron/scheduler";
import { apiRouter } from "./api/routes";
import { createChildLogger } from "./utils/logger";

const log = createChildLogger("server");

const app = express();
app.use(express.json());
app.use("/api", apiRouter);

const server = app.listen(config.port, () => {
  log.info(
    { port: config.port, testnet: config.testnet, prod: config.prod },
    "Server started",
  );
  if (config.prod) {
    startScheduler();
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

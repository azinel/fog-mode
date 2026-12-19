import { loadConfig } from "./config/env.js";
import { createLogger } from "./utils/logger.js";
import { createApp } from "./app.js";
import { createDynamoDocClient } from "./repositories/dynamoClient.js";
import { createSnsClient } from "./notifications/snsClient.js";

function startServer() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    const fallbackLogger = createLogger({ level: "error" });
    fallbackLogger.error("Failed to start server due to invalid configuration", {
      err,
    });
    process.exit(1);
  }

  const logger = createLogger({
    level: config.logLevel,
    secretValues: [config.railcoreKey],
  });

  const dynamoDocClient =
    config.journeyStorageDriver === "dynamodb"
      ? createDynamoDocClient({ config })
      : undefined;

  const snsClient =
    config.notificationProvider === "sns"
      ? createSnsClient({ config })
      : undefined;

  const app = createApp({
    config,
    logger,
    services: {
      dynamoDocClient,
      snsClient,
    },
  });

  const server = app.listen(config.port, config.host, () => {
    logger.info("Fog Mode server listening", {
      host: config.host,
      port: config.port,
      environment: config.nodeEnv,
      monitoringEnabled: config.monitoringEnabled,
      monitoringSchedulerMode: config.monitoringSchedulerMode,
      notificationProvider: config.notificationProvider,
    });

    if (config.monitoringEnabled && config.monitoringSchedulerMode === "local") {
      app.locals.monitoringScheduler?.start();
    } else if (
      config.monitoringEnabled &&
      config.monitoringSchedulerMode === "external"
    ) {
      logger.info(
        "In-process monitoring scheduler skipped; external scheduler mode is active",
        { monitoringSchedulerMode: config.monitoringSchedulerMode }
      );
    }
  });

  server.on("error", (err) => {
    logger.error("HTTP server error", { err });
    process.exit(1);
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info("Shutdown signal received", { signal });
    app.locals.monitoringScheduler?.stop();

    const forceTimer = setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        logger.error("Error while closing HTTP server", { err });
        process.exit(1);
      }
      logger.info("HTTP server closed cleanly");
      process.exit(0);
    });
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", {
      err: reason instanceof Error ? reason : new Error(String(reason)),
    });
    shutdown("unhandledRejection");
  });

  process.on("uncaughtException", (err) => {
    logger.error("Uncaught exception", { err });
    shutdown("uncaughtException");
  });
}

startServer();

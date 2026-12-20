import express from "express";
import { createSecurityMiddleware } from "./middleware/security.js";
import { createRequestLogger } from "./middleware/requestLogger.js";
import {
  createErrorHandler,
  notFoundHandler,
} from "./middleware/errorHandler.js";
import { createHealthService } from "./services/health.service.js";
import { createRailcoreService } from "./services/railcore.service.js";
import * as connectionRiskService from "./services/connectionRisk.service.js";
import { createJourneyRepository } from "./repositories/journey.repository.js";
import { createMonitoringEventRepository } from "./repositories/monitoringEvent.repository.js";
import { createMonitoringLockRepository } from "./repositories/monitoringLock.repository.js";
import { createNotificationRepository } from "./repositories/notification.repository.js";
import { createDynamoDocClient } from "./repositories/dynamoClient.js";
import { createNotificationAdapter } from "./notifications/notification.adapter.js";
import { createSnsClient } from "./notifications/snsClient.js";
import { createSubscriptionService } from "./notifications/snsSubscription.service.js";
import { createJourneyService } from "./services/journey.service.js";
import { createNotificationService } from "./services/notification.service.js";
import { createMonitoringService } from "./services/monitoring.service.js";
import { createMonitoringScheduler } from "./services/monitoring.scheduler.js";
import { createHealthController } from "./controllers/health.controller.js";
import { createTrainsController } from "./controllers/trains.controller.js";
import { createStationsController } from "./controllers/stations.controller.js";
import { createConnectionsController } from "./controllers/connections.controller.js";
import { createJourneysController } from "./controllers/journeys.controller.js";
import { createMonitoringController } from "./controllers/monitoring.controller.js";
import { createNotificationsController } from "./controllers/notifications.controller.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { createApiRouter } from "./routes/index.js";
import { createLogger } from "./utils/logger.js";

/**
 * Builds and configures the Express application instance.
 */
export function createApp({ config, logger, services = {} }) {
  const app = express();

  const appLogger =
    logger ||
    createLogger({
      level: config.logLevel,
      secretValues: [config.railcoreKey],
    });

  const healthService =
    services.healthService || createHealthService({ config });
  const railcoreService =
    services.railcoreService ||
    createRailcoreService({
      config,
      fetchImpl: services.fetchImpl,
      logger: appLogger,
    });
  const riskService = services.connectionRiskService || connectionRiskService;
  const dynamoDocClient =
    services.dynamoDocClient ||
    (config.journeyStorageDriver === "dynamodb"
      ? createDynamoDocClient({ config })
      : undefined);
  const journeyRepository =
    services.journeyRepository ||
    createJourneyRepository({
      config,
      logger: appLogger,
      docClient: dynamoDocClient,
    });
  const snsClient =
    services.snsClient ||
    (config.notificationProvider === "sns"
      ? createSnsClient({ config })
      : undefined);
  const subscriptionService =
    services.subscriptionService !== undefined
      ? services.subscriptionService
      : createSubscriptionService({
          config,
          snsClient,
          journeyRepository,
          logger: appLogger,
        });
  const journeyService =
    services.journeyService ||
    createJourneyService({
      journeyRepository,
      railcoreService,
      connectionRiskService: riskService,
      subscriptionService,
    });
  const monitoringEventRepository =
    services.monitoringEventRepository ||
    createMonitoringEventRepository({
      config,
      logger: appLogger,
      docClient: dynamoDocClient,
    });
  const monitoringLockRepository =
    services.monitoringLockRepository !== undefined
      ? services.monitoringLockRepository
      : createMonitoringLockRepository({
          config,
          logger: appLogger,
          docClient: dynamoDocClient,
        });
  const notificationRepository =
    services.notificationRepository ||
    createNotificationRepository({
      config,
      logger: appLogger,
      docClient: dynamoDocClient,
    });
  const notificationAdapter =
    services.notificationAdapter ||
    createNotificationAdapter({
      config,
      logger: appLogger,
      snsClient,
    });
  const notificationService =
    services.notificationService ||
    createNotificationService({
      notificationRepository,
      monitoringEventRepository,
      journeyRepository,
      deliveryAdapter: notificationAdapter,
      subscriptionService,
      logger: appLogger,
      maxRetries: config.notificationMaxRetries,
      retryDelayMs: config.notificationRetryDelayMs,
    });
  const monitoringService =
    services.monitoringService ||
    createMonitoringService({
      journeyRepository,
      monitoringEventRepository,
      monitoringLockRepository,
      journeyService,
      railcoreService,
      notificationService,
      logger: appLogger,
      cycleTimeoutMs: config.monitoringCycleTimeoutMs,
      dedupeWindowMs: config.monitoringDedupeWindowMs,
      lockTtlMs: config.monitoringLockTtlMs,
    });
  const monitoringScheduler =
    services.monitoringScheduler ||
    createMonitoringScheduler({
      monitoringService,
      intervalMs: config.monitoringIntervalMs,
      logger: appLogger,
    });

  const healthController = createHealthController(healthService);
  const trainsController = createTrainsController(railcoreService);
  const stationsController = createStationsController(railcoreService);
  const connectionsController = createConnectionsController(riskService);
  const journeysController = createJourneysController(journeyService);
  const monitoringController = createMonitoringController({
    monitoringService,
    monitoringScheduler,
    config,
  });
  const notificationsController = createNotificationsController(notificationService);

  app.locals.monitoringService = monitoringService;
  app.locals.monitoringScheduler = monitoringScheduler;
  app.locals.notificationService = notificationService;

  app.disable("x-powered-by");

  app.use(createSecurityMiddleware(config));
  app.use(createRequestLogger(appLogger));
  app.use(express.json({ limit: config.jsonBodyLimit }));
  app.use(express.urlencoded({ extended: false, limit: config.jsonBodyLimit }));

  app.use("/health", createHealthRouter(healthController));
  app.use(
    "/api/v1",
    createApiRouter({
      healthController,
      trainsController,
      stationsController,
      connectionsController,
      journeysController,
      monitoringController,
      notificationsController,
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(appLogger));

  return app;
}

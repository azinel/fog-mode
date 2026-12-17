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
import { createJourneyService } from "./services/journey.service.js";
import { createHealthController } from "./controllers/health.controller.js";
import { createTrainsController } from "./controllers/trains.controller.js";
import { createStationsController } from "./controllers/stations.controller.js";
import { createConnectionsController } from "./controllers/connections.controller.js";
import { createJourneysController } from "./controllers/journeys.controller.js";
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
  const journeyRepository =
    services.journeyRepository ||
    createJourneyRepository({
      config,
      logger: appLogger,
      docClient: services.dynamoDocClient,
    });
  const journeyService =
    services.journeyService ||
    createJourneyService({
      journeyRepository,
      railcoreService,
      connectionRiskService: riskService,
    });

  const healthController = createHealthController(healthService);
  const trainsController = createTrainsController(railcoreService);
  const stationsController = createStationsController(railcoreService);
  const connectionsController = createConnectionsController(riskService);
  const journeysController = createJourneysController(journeyService);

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
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(appLogger));

  return app;
}

import { Router } from "express";
import { createHealthRouter } from "./health.routes.js";
import { createTrainsRouter } from "./trains.routes.js";
import { createStationsRouter } from "./stations.routes.js";
import { createConnectionsRouter } from "./connections.routes.js";
import { createJourneysRouter } from "./journeys.routes.js";
import { createMonitoringRouter } from "./monitoring.routes.js";

export function createApiRouter({
  healthController,
  trainsController,
  stationsController,
  connectionsController,
  journeysController,
  monitoringController,
}) {
  const router = Router();

  router.use("/health", createHealthRouter(healthController));
  router.use("/trains", createTrainsRouter(trainsController));
  router.use("/stations", createStationsRouter(stationsController));
  router.use("/connections", createConnectionsRouter(connectionsController));
  router.use("/journeys", createJourneysRouter(journeysController));
  if (monitoringController) {
    router.use("/monitoring", createMonitoringRouter(monitoringController));
  }

  return router;
}

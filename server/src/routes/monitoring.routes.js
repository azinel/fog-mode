import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const runMonitoringSchema = {
  body: {
    allowUnknown: false,
    fields: {
      force: {
        type: "boolean",
        default: false,
      },
    },
  },
};

const listEventsSchema = {
  query: {
    allowUnknown: false,
    fields: {
      journeyId: {
        type: "string",
        pattern: UUID_REGEX,
        patternMessage: "journeyId must be a valid UUID",
      },
      limit: {
        type: "number",
        integer: true,
        min: 1,
        max: 500,
      },
    },
  },
};

export function createMonitoringRouter(monitoringController) {
  const router = Router();

  router.post(
    "/run",
    validateRequest(runMonitoringSchema),
    monitoringController.runCycle
  );
  router.get("/status", monitoringController.getStatus);
  router.get(
    "/events",
    validateRequest(listEventsSchema),
    monitoringController.listEvents
  );

  return router;
}

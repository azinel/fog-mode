import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const NOTIFICATION_STATUSES = ["PENDING", "SENT", "FAILED"];
const NOTIFICATION_TYPES = [
  "CONNECTION_AT_RISK",
  "CONNECTION_MISSED",
  "CONNECTION_RISK_IMPROVED",
  "MONITORING_DATA_UNAVAILABLE",
];

const idParamsSchema = {
  params: {
    allowUnknown: false,
    fields: {
      id: {
        type: "string",
        required: true,
        pattern: UUID_REGEX,
        patternMessage: "id must be a valid UUID",
      },
    },
  },
};

const listNotificationsSchema = {
  query: {
    allowUnknown: false,
    fields: {
      journeyId: {
        type: "string",
        pattern: UUID_REGEX,
        patternMessage: "journeyId must be a valid UUID",
      },
      status: {
        type: "string",
        uppercase: true,
        enum: NOTIFICATION_STATUSES,
      },
      type: {
        type: "string",
        uppercase: true,
        enum: NOTIFICATION_TYPES,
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

export function createNotificationsRouter(notificationsController) {
  const router = Router();

  router.get(
    "/",
    validateRequest(listNotificationsSchema),
    notificationsController.list
  );
  router.get(
    "/:id",
    validateRequest(idParamsSchema),
    notificationsController.getById
  );
  router.post(
    "/:id/retry",
    validateRequest(idParamsSchema),
    notificationsController.retry
  );

  return router;
}

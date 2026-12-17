import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";
import { ValidationError } from "../utils/errors.js";

const directRiskSchema = {
  body: {
    allowUnknown: false,
    fields: {
      trainArrival: {
        type: "isoDate",
        required: true,
      },
      trainDeparture: {
        type: "isoDate",
        required: true,
      },
      minimumTransferMinutes: {
        type: "number",
        min: 0,
        max: 1440,
        default: 10,
      },
    },
  },
};

const ALLOWED_NORMALIZED_KEYS = new Set([
  "inbound",
  "outbound",
  "minimumTransferMinutes",
  "maxDataAgeMinutes",
]);

function validateRiskPayload(req, res, next) {
  const body = req.body;
  if (
    body !== null &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    ("inbound" in body || "outbound" in body)
  ) {
    const unknownKeys = Object.keys(body).filter(
      (key) => !ALLOWED_NORMALIZED_KEYS.has(key)
    );
    if (unknownKeys.length > 0) {
      return next(
        new ValidationError(
          "Request validation failed",
          unknownKeys.map((field) => ({
            location: "body",
            field,
            message: `Unknown field '${field}' is not allowed`,
          }))
        )
      );
    }
    req.validated = { body };
    return next();
  }

  return validateRequest(directRiskSchema)(req, res, next);
}

export function createConnectionsRouter(connectionsController) {
  const router = Router();

  router.post(
    "/risk",
    validateRiskPayload,
    connectionsController.assessRisk
  );

  return router;
}

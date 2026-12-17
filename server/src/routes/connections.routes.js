import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const riskRequestSchema = {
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

export function createConnectionsRouter(connectionsController) {
  const router = Router();

  router.post(
    "/risk",
    validateRequest(riskRequestSchema),
    connectionsController.assessRisk
  );

  return router;
}

import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const trainNumberSchema = {
  params: {
    allowUnknown: false,
    fields: {
      trainNumber: {
        type: "string",
        required: true,
        pattern: /^\d{4,6}$/,
        patternMessage: "trainNumber must be a 4 to 6 digit number",
      },
    },
  },
};

export function createTrainsRouter(trainsController) {
  const router = Router();

  router.get(
    "/:trainNumber/live",
    validateRequest(trainNumberSchema),
    trainsController.getLive
  );

  router.get(
    "/:trainNumber/schedule",
    validateRequest(trainNumberSchema),
    trainsController.getSchedule
  );

  return router;
}

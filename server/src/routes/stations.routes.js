import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const stationCodeSchema = {
  params: {
    allowUnknown: false,
    fields: {
      stationCode: {
        type: "string",
        required: true,
        uppercase: true,
        pattern: /^[A-Z0-9]{1,8}$/,
        patternMessage: "stationCode must be 1 to 8 alphanumeric characters",
      },
    },
  },
};

export function createStationsRouter(stationsController) {
  const router = Router();

  router.get(
    "/:stationCode/live",
    validateRequest(stationCodeSchema),
    stationsController.getLiveBoard
  );

  return router;
}

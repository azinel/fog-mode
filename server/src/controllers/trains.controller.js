import { asyncHandler } from "../utils/asyncHandler.js";

export function createTrainsController(railcoreService) {
  return {
    getLive: asyncHandler(async (req, res) => {
      const { trainNumber } = req.validated.params;
      const data = await railcoreService.getTrainLive(trainNumber);
      res.status(200).json({ data });
    }),

    getSchedule: asyncHandler(async (req, res) => {
      const { trainNumber } = req.validated.params;
      const data = await railcoreService.getTrainSchedule(trainNumber);
      res.status(200).json({ data });
    }),
  };
}

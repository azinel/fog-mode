import { asyncHandler } from "../utils/asyncHandler.js";

export function createStationsController(railcoreService) {
  return {
    getLiveBoard: asyncHandler(async (req, res) => {
      const { stationCode } = req.validated.params;
      const data = await railcoreService.getStationLive(stationCode);
      res.status(200).json({ data });
    }),
  };
}

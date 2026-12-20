import { asyncHandler } from "../utils/asyncHandler.js";

export function createJourneysController(journeyService) {
  return {
    create: asyncHandler(async (req, res) => {
      const journey = await journeyService.createJourney(req.validated.body);
      res.status(201).json({ data: journey });
    }),

    list: asyncHandler(async (req, res) => {
      const journeys = await journeyService.listJourneys(req.validated.query);
      res.status(200).json({ data: journeys });
    }),

    getById: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const { includeRisk } = req.validated.query;
      const journey = await journeyService.getJourneyById(id, { includeRisk });
      res.status(200).json({ data: journey });
    }),

    update: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const journey = await journeyService.updateJourney(id, req.validated.body);
      res.status(200).json({ data: journey });
    }),

    syncSubscription: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const journey = await journeyService.syncJourneySubscription(id);
      res.status(200).json({ data: journey });
    }),

    remove: asyncHandler(async (req, res) => {
      const { id } = req.validated.params;
      const result = await journeyService.deleteJourney(id);
      res.status(200).json({ data: result });
    }),
  };
}

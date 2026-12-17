import { Router } from "express";
import { validateRequest } from "../middleware/validate.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRAIN_NUMBER_REGEX = /^\d{4,6}$/;
const STATION_CODE_REGEX = /^[A-Z0-9]{1,8}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONITORING_STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED"];

const idParamsSchema = {
  allowUnknown: false,
  fields: {
    id: {
      type: "string",
      required: true,
      pattern: UUID_REGEX,
      patternMessage: "id must be a valid UUID",
    },
  },
};

const createJourneySchema = {
  body: {
    allowUnknown: false,
    fields: {
      firstTrainNumber: {
        type: "string",
        required: true,
        pattern: TRAIN_NUMBER_REGEX,
        patternMessage: "firstTrainNumber must be a 4 to 6 digit number",
      },
      connectingTrainNumber: {
        type: "string",
        required: true,
        pattern: TRAIN_NUMBER_REGEX,
        patternMessage: "connectingTrainNumber must be a 4 to 6 digit number",
      },
      interchangeStationCode: {
        type: "string",
        required: true,
        uppercase: true,
        pattern: STATION_CODE_REGEX,
        patternMessage: "interchangeStationCode must be 1 to 8 alphanumeric characters",
      },
      minimumTransferMinutes: {
        type: "number",
        min: 0,
        max: 1440,
        default: 10,
      },
      journeyDate: {
        type: "string",
        required: true,
        pattern: DATE_REGEX,
        patternMessage: "journeyDate must be in YYYY-MM-DD format",
      },
      monitoringStatus: {
        type: "string",
        uppercase: true,
        enum: MONITORING_STATUSES,
        default: "ACTIVE",
      },
    },
  },
};

const listJourneysSchema = {
  query: {
    allowUnknown: false,
    fields: {
      monitoringStatus: {
        type: "string",
        uppercase: true,
        enum: MONITORING_STATUSES,
      },
      journeyDate: {
        type: "string",
        pattern: DATE_REGEX,
        patternMessage: "journeyDate must be in YYYY-MM-DD format",
      },
    },
  },
};

const getJourneySchema = {
  params: idParamsSchema,
  query: {
    allowUnknown: false,
    fields: {
      includeRisk: {
        type: "boolean",
        default: false,
      },
    },
  },
};

const updateJourneySchema = {
  params: idParamsSchema,
  body: {
    allowUnknown: false,
    fields: {
      firstTrainNumber: {
        type: "string",
        pattern: TRAIN_NUMBER_REGEX,
        patternMessage: "firstTrainNumber must be a 4 to 6 digit number",
      },
      connectingTrainNumber: {
        type: "string",
        pattern: TRAIN_NUMBER_REGEX,
        patternMessage: "connectingTrainNumber must be a 4 to 6 digit number",
      },
      interchangeStationCode: {
        type: "string",
        uppercase: true,
        pattern: STATION_CODE_REGEX,
        patternMessage: "interchangeStationCode must be 1 to 8 alphanumeric characters",
      },
      minimumTransferMinutes: {
        type: "number",
        min: 0,
        max: 1440,
      },
      journeyDate: {
        type: "string",
        pattern: DATE_REGEX,
        patternMessage: "journeyDate must be in YYYY-MM-DD format",
      },
      monitoringStatus: {
        type: "string",
        uppercase: true,
        enum: MONITORING_STATUSES,
      },
    },
  },
};

const deleteJourneySchema = {
  params: idParamsSchema,
};

export function createJourneysRouter(journeysController) {
  const router = Router();

  router.post("/", validateRequest(createJourneySchema), journeysController.create);
  router.get("/", validateRequest(listJourneysSchema), journeysController.list);
  router.get("/:id", validateRequest(getJourneySchema), journeysController.getById);
  router.patch("/:id", validateRequest(updateJourneySchema), journeysController.update);
  router.delete("/:id", validateRequest(deleteJourneySchema), journeysController.remove);

  return router;
}

import crypto from "node:crypto";
import { ConflictError, NotFoundError, ValidationError } from "../utils/errors.js";

const CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_WITH_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

const UPDATABLE_FIELDS = [
  "firstTrainNumber",
  "connectingTrainNumber",
  "interchangeStationCode",
  "minimumTransferMinutes",
  "journeyDate",
  "monitoringStatus",
];

function assertValidCalendarDate(dateStr, location = "body") {
  if (typeof dateStr !== "string" || !CALENDAR_DATE_REGEX.test(dateStr)) {
    throw new ValidationError("Request validation failed", [
      {
        location,
        field: "journeyDate",
        message: "journeyDate must be in YYYY-MM-DD format",
      },
    ]);
  }

  const [year, month, day] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ValidationError("Request validation failed", [
      {
        location,
        field: "journeyDate",
        message: "journeyDate must be a valid calendar date",
      },
    ]);
  }
}

function assertDistinctTrains(firstTrainNumber, connectingTrainNumber) {
  if (firstTrainNumber === connectingTrainNumber) {
    throw new ValidationError("Request validation failed", [
      {
        location: "body",
        field: "connectingTrainNumber",
        message: "connectingTrainNumber must be different from firstTrainNumber",
      },
    ]);
  }
}

function hasFullIsoTimestamp(value) {
  return typeof value === "string" && ISO_DATETIME_WITH_DATE_REGEX.test(value.trim());
}

function buildFallbackUnknownRisk(journey, reason) {
  return {
    risk: "UNKNOWN",
    availableMinutes: null,
    requiredBufferMinutes: journey.minimumTransferMinutes,
    remainingBufferMinutes: null,
    confidence: {
      level: "none",
      status: "insufficient",
      inboundTimingType: "unknown",
      outboundTimingType: "unknown",
      isStale: true,
      hasConflicts: false,
      hasMissingDelay: true,
    },
    details: {
      inboundArrival: null,
      outboundDeparture: null,
      inboundDelayMinutes: null,
      outboundDelayMinutes: null,
      stationCode: journey.interchangeStationCode,
    },
    reasons: [reason],
  };
}

function findStopForStation(trainLive, stationCode) {
  return (
    trainLive?.stops?.find((stop) => stop.stationCode === stationCode) || null
  );
}

/**
 * Journey management service handling validation, duplicate prevention,
 * repository persistence, and integration with RailCore + the connection risk engine.
 */
export function createJourneyService({
  journeyRepository,
  railcoreService,
  connectionRiskService,
}) {
  async function assessJourneyRisk(
    journey,
    { railcoreClient = railcoreService, throwOnUpstreamError = false } = {}
  ) {
    if (!railcoreClient || !connectionRiskService) {
      if (throwOnUpstreamError) {
        throw new Error("RailCore or connection risk service is unavailable");
      }
      return buildFallbackUnknownRisk(
        journey,
        "RailCore or connection risk service is unavailable"
      );
    }

    let inboundTrainLive = null;
    let outboundTrainLive = null;

    try {
      [inboundTrainLive, outboundTrainLive] = await Promise.all([
        railcoreClient.getTrainLive(journey.firstTrainNumber),
        railcoreClient.getTrainLive(journey.connectingTrainNumber),
      ]);
    } catch (err) {
      if (throwOnUpstreamError) {
        throw err;
      }
      return buildFallbackUnknownRisk(
        journey,
        `Unable to retrieve live RailCore data for journey risk check (${err.code || "UPSTREAM_ERROR"})`
      );
    }

    let inboundStop = findStopForStation(
      inboundTrainLive,
      journey.interchangeStationCode
    );
    let outboundStop = findStopForStation(
      outboundTrainLive,
      journey.interchangeStationCode
    );

    let inboundLeg = inboundStop
      ? {
          stop: inboundStop,
          train: inboundTrainLive.train,
          freshness: inboundTrainLive.freshness,
          conflicts: inboundTrainLive.conflicts,
          hasConflicts: inboundTrainLive.hasConflicts,
        }
      : null;

    let outboundLeg = outboundStop
      ? {
          stop: outboundStop,
          train: outboundTrainLive.train,
          freshness: outboundTrainLive.freshness,
          conflicts: outboundTrainLive.conflicts,
          hasConflicts: outboundTrainLive.hasConflicts,
        }
      : null;

    const needsStationBoardFallback =
      !inboundLeg ||
      !outboundLeg ||
      (!hasFullIsoTimestamp(inboundStop?.live?.arrival) &&
        !hasFullIsoTimestamp(inboundStop?.scheduled?.arrival)) ||
      (!hasFullIsoTimestamp(outboundStop?.live?.departure) &&
        !hasFullIsoTimestamp(outboundStop?.scheduled?.departure));

    if (needsStationBoardFallback && typeof railcoreClient.getStationLive === "function") {
      try {
        const stationBoard = await railcoreClient.getStationLive(
          journey.interchangeStationCode
        );
        const inboundBoardEntry = stationBoard.trains.find(
          (t) => t.trainNumber === journey.firstTrainNumber
        );
        const outboundBoardEntry = stationBoard.trains.find(
          (t) => t.trainNumber === journey.connectingTrainNumber
        );

        if (inboundBoardEntry) {
          inboundLeg = {
            stop: inboundBoardEntry,
            stationCode: stationBoard.station.stationCode,
            freshness: stationBoard.freshness,
            conflicts: stationBoard.conflicts,
            hasConflicts: stationBoard.hasConflicts,
          };
        }
        if (outboundBoardEntry) {
          outboundLeg = {
            stop: outboundBoardEntry,
            stationCode: stationBoard.station.stationCode,
            freshness: stationBoard.freshness,
            conflicts: stationBoard.conflicts,
            hasConflicts: stationBoard.hasConflicts,
          };
        }
      } catch {
        // Keep whatever normalized train-live legs were available
      }
    }

    if (!inboundLeg || !outboundLeg) {
      return buildFallbackUnknownRisk(
        journey,
        `Interchange station ${journey.interchangeStationCode} was not found for one or both trains`
      );
    }

    try {
      return connectionRiskService.evaluateConnectionRisk({
        inbound: inboundLeg,
        outbound: outboundLeg,
        minimumTransferMinutes: journey.minimumTransferMinutes,
      });
    } catch (err) {
      return buildFallbackUnknownRisk(
        journey,
        err?.message || "Normalized RailCore timings could not be evaluated"
      );
    }
  }

  return {
    async createJourney(input) {
      assertValidCalendarDate(input.journeyDate);
      assertDistinctTrains(input.firstTrainNumber, input.connectingTrainNumber);

      const monitoringStatus = input.monitoringStatus || "ACTIVE";
      if (monitoringStatus !== "ARCHIVED") {
        const duplicate = await journeyRepository.findDuplicate({
          firstTrainNumber: input.firstTrainNumber,
          connectingTrainNumber: input.connectingTrainNumber,
          interchangeStationCode: input.interchangeStationCode,
          journeyDate: input.journeyDate,
        });
        if (duplicate) {
          throw new ConflictError(
            "An active or paused journey for this connection and date already exists",
            { existingJourneyId: duplicate.id }
          );
        }
      }

      const now = new Date().toISOString();
      const journey = {
        id: crypto.randomUUID(),
        firstTrainNumber: input.firstTrainNumber,
        connectingTrainNumber: input.connectingTrainNumber,
        interchangeStationCode: input.interchangeStationCode,
        minimumTransferMinutes: input.minimumTransferMinutes ?? 10,
        journeyDate: input.journeyDate,
        monitoringStatus,
        latestRisk: null,
        latestRiskAssessment: null,
        lastCheckedAt: null,
        lastCheckStatus: null,
        lastCheckError: null,
        lastTransitionAt: null,
        createdAt: now,
        updatedAt: now,
      };

      return journeyRepository.create(journey);
    },

    async listJourneys(filters = {}) {
      if (filters.journeyDate !== undefined) {
        assertValidCalendarDate(filters.journeyDate, "query");
      }
      return journeyRepository.findAll(filters);
    },

    async getJourneyById(id, { includeRisk = false } = {}) {
      const journey = await journeyRepository.findById(id);
      if (!journey) {
        throw new NotFoundError(`Journey not found: ${id}`);
      }

      if (!includeRisk) {
        return journey;
      }

      const riskAssessment = await assessJourneyRisk(journey);
      return {
        ...journey,
        riskAssessment,
      };
    },

    async updateJourney(id, updates) {
      const hasUpdatableField = UPDATABLE_FIELDS.some(
        (field) => updates[field] !== undefined
      );
      if (!hasUpdatableField) {
        throw new ValidationError("Request validation failed", [
          {
            location: "body",
            field: "body",
            message: "At least one updatable journey field must be provided",
          },
        ]);
      }

      const existing = await journeyRepository.findById(id);
      if (!existing) {
        throw new NotFoundError(`Journey not found: ${id}`);
      }

      if (updates.journeyDate !== undefined) {
        assertValidCalendarDate(updates.journeyDate);
      }

      const nextState = {
        ...existing,
        ...updates,
      };

      assertDistinctTrains(
        nextState.firstTrainNumber,
        nextState.connectingTrainNumber
      );

      if (nextState.monitoringStatus !== "ARCHIVED") {
        const duplicate = await journeyRepository.findDuplicate({
          firstTrainNumber: nextState.firstTrainNumber,
          connectingTrainNumber: nextState.connectingTrainNumber,
          interchangeStationCode: nextState.interchangeStationCode,
          journeyDate: nextState.journeyDate,
          excludeId: id,
        });
        if (duplicate) {
          throw new ConflictError(
            "Another active or paused journey for this connection and date already exists",
            { existingJourneyId: duplicate.id }
          );
        }
      }

      return journeyRepository.update(
        id,
        {
          ...updates,
          updatedAt: new Date().toISOString(),
        },
        existing.version !== undefined
          ? { expectedVersion: existing.version }
          : undefined
      );
    },

    async deleteJourney(id) {
      await journeyRepository.delete(id);
      return { deleted: true, id };
    },

    assessJourneyRisk,
  };
}

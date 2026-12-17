import { UpstreamError } from "../utils/errors.js";

const CONFIRMED_LIVE_BASES = new Set(["ACTUAL", "CONFIRMED", "REPORTED"]);
const PREDICTED_BASES = new Set([
  "PREDICTED",
  "ESTIMATED",
  "FORECAST",
  "EXPECTED",
  "APPROXIMATE",
]);
const SCHEDULED_BASES = new Set(["SCHEDULED", "TIMETABLE", "PLANNED"]);
const STALE_FRESHNESS_STATES = new Set(["STALE", "EXPIRED", "OUTDATED", "UNAVAILABLE"]);
const NOT_STARTED_STATUSES = new Set(["NOT_STARTED", "SCHEDULED", "UPCOMING"]);
const ISO_DATETIME_WITH_DATE_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pickString(obj, keys) {
  for (const key of keys) {
    const val = obj?.[key];
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    } else if (typeof val === "number" && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function pickOptionalNumber(obj, keys) {
  for (const key of keys) {
    const val = obj?.[key];
    if (val === undefined || val === null || val === "" || typeof val === "boolean") {
      continue;
    }
    const parsed = typeof val === "number" ? val : Number(val);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function pickOptionalBoolean(obj, keys) {
  for (const key of keys) {
    const val = obj?.[key];
    if (typeof val === "boolean") {
      return val;
    }
  }
  return null;
}

function extractEnvelope(payload) {
  if (!isPlainObject(payload)) {
    throw new UpstreamError(
      "Malformed payload received from RailCore service",
      502,
      "UPSTREAM_MALFORMED_RESPONSE"
    );
  }

  const meta = isPlainObject(payload.meta) ? payload.meta : null;

  if (Object.prototype.hasOwnProperty.call(payload, "data")) {
    if (!isPlainObject(payload.data)) {
      throw new UpstreamError(
        "Malformed data object received from RailCore service",
        502,
        "UPSTREAM_MALFORMED_RESPONSE"
      );
    }
    return { root: payload.data, meta };
  }

  return { root: payload, meta };
}

function pickArray(obj, candidateKeys, { fallbackStopScan = false, errorMessage } = {}) {
  for (const key of candidateKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      if (!Array.isArray(obj[key])) {
        throw new UpstreamError(
          errorMessage || `Malformed '${key}' array in RailCore response`,
          502,
          "UPSTREAM_MALFORMED_RESPONSE"
        );
      }
      return obj[key];
    }
  }

  if (fallbackStopScan) {
    const found = Object.values(obj).find(
      (value) =>
        Array.isArray(value) &&
        value.some(
          (item) =>
            isPlainObject(item) &&
            ("stop_type" in item || "station_code" in item || "stationCode" in item)
        )
    );
    if (found) {
      return found;
    }
  }

  throw new UpstreamError(
    errorMessage || "Missing expected list in RailCore response",
    502,
    "UPSTREAM_MALFORMED_RESPONSE"
  );
}

/**
 * Classifies timing basis without ever upgrading predicted, estimated, unstarted,
 * or unknown timings to confirmed live.
 */
export function normalizeTimingBasis(
  rawBasis,
  { hasActualTiming = false, hasOnlyEstimatedTiming = false, status = null } = {}
) {
  const normalized =
    typeof rawBasis === "string" ? rawBasis.trim().toUpperCase() : "";
  const normalizedStatus =
    typeof status === "string" ? status.trim().toUpperCase() : "";

  if (NOT_STARTED_STATUSES.has(normalizedStatus)) {
    return {
      timingBasis: normalized || "UNKNOWN",
      timingClassification: SCHEDULED_BASES.has(normalized) ? "scheduled" : "predicted",
      isConfirmedLive: false,
    };
  }

  if (CONFIRMED_LIVE_BASES.has(normalized)) {
    return {
      timingBasis: normalized,
      timingClassification: "confirmed_live",
      isConfirmedLive: true,
    };
  }

  if (normalized === "LIVE") {
    if (hasActualTiming || !hasOnlyEstimatedTiming) {
      return {
        timingBasis: "LIVE",
        timingClassification: "confirmed_live",
        isConfirmedLive: true,
      };
    }

    return {
      timingBasis: "LIVE",
      timingClassification: "predicted",
      isConfirmedLive: false,
    };
  }

  if (PREDICTED_BASES.has(normalized)) {
    return {
      timingBasis: normalized,
      timingClassification: "predicted",
      isConfirmedLive: false,
    };
  }

  if (SCHEDULED_BASES.has(normalized)) {
    return {
      timingBasis: normalized,
      timingClassification: "scheduled",
      isConfirmedLive: false,
    };
  }

  return {
    timingBasis: normalized || "UNKNOWN",
    timingClassification: "unknown",
    isConfirmedLive: false,
  };
}

function normalizeFreshness(rootObj, metaObj) {
  const rootFreshness = isPlainObject(rootObj?.freshness) ? rootObj.freshness : {};
  const metaFreshness = isPlainObject(metaObj?.freshness) ? metaObj.freshness : {};

  const state =
    pickString(rootFreshness, ["state", "status", "mode"]) ??
    pickString(metaFreshness, ["state", "status", "mode"]) ??
    pickString(rootObj, ["freshness_state"]);

  const retrievedAt =
    pickString(rootFreshness, ["retrieved_at", "retrievedAt", "updated_at", "updatedAt"]) ??
    pickString(metaFreshness, ["retrieved_at", "retrievedAt", "updated_at", "updatedAt"]) ??
    pickString(rootObj, ["retrieved_at", "retrievedAt"]) ??
    pickString(metaObj, ["timestamp"]);

  return {
    state: state ? state.toUpperCase() : null,
    retrievedAt,
  };
}

function normalizePlatform(item) {
  return pickString(item, [
    "platform",
    "platform_number",
    "platformNumber",
    "expected_platform",
    "expectedPlatform",
  ]);
}

function normalizeCancellation(item) {
  if (!isPlainObject(item?.cancellation)) {
    return null;
  }

  const status = pickString(item.cancellation, ["status"]);
  const fullyCancelled = pickOptionalBoolean(item.cancellation, [
    "fully_cancelled",
    "fullyCancelled",
  ]);
  const message = pickString(item.cancellation, ["message"]);

  return {
    status,
    fullyCancelled,
    message,
  };
}

function parseIsoTimeMs(value) {
  if (typeof value !== "string" || !ISO_DATETIME_WITH_DATE_REGEX.test(value)) {
    return null;
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function checkTimingDelayConflict({
  scheduledTime,
  liveTime,
  delayMinutes,
  kind,
  identifier,
  conflicts,
}) {
  if (delayMinutes === null) {
    return;
  }
  const scheduledMs = parseIsoTimeMs(scheduledTime);
  const liveMs = parseIsoTimeMs(liveTime);

  if (scheduledMs !== null && liveMs !== null) {
    const computedMinutes = Math.round((liveMs - scheduledMs) / 60000);
    if (Math.abs(computedMinutes - delayMinutes) > 1) {
      conflicts.push({
        type: "TIMING_DELAY_MISMATCH",
        identifier,
        field: kind,
        message: `Reported ${kind} delay (${delayMinutes}m) differs from scheduled vs live timestamp delta (${computedMinutes}m)`,
        reportedDelayMinutes: delayMinutes,
        computedDeltaMinutes: computedMinutes,
      });
    }
    return;
  }

  if (
    delayMinutes === 0 &&
    typeof scheduledTime === "string" &&
    typeof liveTime === "string" &&
    HH_MM_REGEX.test(scheduledTime) &&
    HH_MM_REGEX.test(liveTime) &&
    scheduledTime !== liveTime
  ) {
    conflicts.push({
      type: "TIMING_DELAY_MISMATCH",
      identifier,
      field: kind,
      message: `Reported ${kind} delay is 0m while scheduled (${scheduledTime}) and live (${liveTime}) times differ`,
      reportedDelayMinutes: 0,
      scheduledTime,
      liveTime,
    });
  }
}

function normalizeStopBase(rawStop, index) {
  if (!isPlainObject(rawStop)) {
    throw new UpstreamError(
      `Malformed stop entry at index ${index} in RailCore response`,
      502,
      "UPSTREAM_MALFORMED_RESPONSE"
    );
  }

  const stationCode = pickString(rawStop, ["station_code", "stationCode", "code"]);
  if (!stationCode) {
    throw new UpstreamError(
      `Missing station_code at stop index ${index} in RailCore response`,
      502,
      "UPSTREAM_MALFORMED_RESPONSE"
    );
  }

  return {
    stopSequence: pickOptionalNumber(rawStop, [
      "stop_sequence",
      "stopSequence",
      "sequence",
      "seq",
    ]),
    stationCode: stationCode.toUpperCase(),
    stationName: pickString(rawStop, ["station_name", "stationName", "name"]),
    stopType: pickString(rawStop, ["stop_type", "stopType", "type"]),
    platform: normalizePlatform(rawStop),
    scheduled: {
      arrival: pickString(rawStop, [
        "sta",
        "scheduled_arrival",
        "scheduledArrival",
        "arrival_time",
        "arrivalTime",
      ]),
      departure: pickString(rawStop, [
        "std",
        "scheduled_departure",
        "scheduledDeparture",
        "departure_time",
        "departureTime",
      ]),
    },
  };
}

function extractLiveTimingsAndBasis(rawItem, status = null) {
  const actualArrival = pickString(rawItem, ["actual_arrival", "actualArrival"]);
  const actualDeparture = pickString(rawItem, ["actual_departure", "actualDeparture"]);
  const estimatedArrival = pickString(rawItem, [
    "estimated_arrival",
    "estimatedArrival",
    "expected_arrival",
    "eta",
  ]);
  const estimatedDeparture = pickString(rawItem, [
    "estimated_departure",
    "estimatedDeparture",
    "expected_departure",
    "etd",
  ]);

  const hasActualTiming = Boolean(actualArrival || actualDeparture);
  const hasEstimatedFields = Boolean(
    rawItem?.estimated_arrival !== undefined ||
      rawItem?.estimatedArrival !== undefined ||
      rawItem?.estimated_departure !== undefined ||
      rawItem?.estimatedDeparture !== undefined ||
      rawItem?.expected_arrival !== undefined ||
      rawItem?.expected_departure !== undefined
  );

  const timing = normalizeTimingBasis(
    pickString(rawItem, ["timing_basis", "timingBasis"]),
    {
      hasActualTiming,
      hasOnlyEstimatedTiming: !hasActualTiming && hasEstimatedFields,
      status,
    }
  );

  return {
    arrival: actualArrival ?? estimatedArrival,
    departure: actualDeparture ?? estimatedDeparture,
    timing,
  };
}

/**
 * Normalizes a RailCore train schedule payload.
 */
export function normalizeTrainSchedule(payload, requestedTrainNumber) {
  const { root, meta } = extractEnvelope(payload);
  const rawStops = pickArray(root, ["stops", "stations", "route", "schedule"], {
    fallbackStopScan: true,
    errorMessage: "Missing schedule stops list in RailCore response",
  });

  const conflicts = [];
  const reportedTrainNumber = pickString(root, ["train_number", "trainNumber"]);
  if (
    reportedTrainNumber &&
    requestedTrainNumber &&
    reportedTrainNumber !== String(requestedTrainNumber)
  ) {
    conflicts.push({
      type: "IDENTIFIER_MISMATCH",
      field: "trainNumber",
      message: `Upstream trainNumber (${reportedTrainNumber}) does not match requested (${requestedTrainNumber})`,
      requested: String(requestedTrainNumber),
      reported: reportedTrainNumber,
    });
  }

  const stops = rawStops.map((rawStop, index) => {
    const base = normalizeStopBase(rawStop, index);
    return {
      ...base,
      haltMinutes: pickOptionalNumber(rawStop, ["halt_minutes", "haltMinutes"]),
      isStop: pickOptionalBoolean(rawStop, ["is_stop", "isStop"]),
      distanceKm: pickOptionalNumber(rawStop, ["distance_km", "distanceKm", "distance"]),
      dayCount: pickOptionalNumber(rawStop, ["day", "day_count", "dayCount"]),
    };
  });

  const originStop =
    stops.find((s) => s.stopType?.toUpperCase() === "ORIGIN") || stops[0] || null;
  const destinationStop =
    stops.find((s) => s.stopType?.toUpperCase() === "DESTINATION") ||
    stops[stops.length - 1] ||
    null;

  return {
    train: {
      trainNumber: reportedTrainNumber || String(requestedTrainNumber),
      trainName: pickString(root, ["train_name", "trainName", "name"]),
      originStationCode:
        pickString(root, [
          "source_station_code",
          "sourceStationCode",
          "origin_station_code",
          "originStationCode",
        ]) ||
        originStop?.stationCode ||
        null,
      originStationName:
        pickString(root, [
          "source_station_name",
          "sourceStationName",
          "origin_station_name",
          "originStationName",
        ]) ||
        originStop?.stationName ||
        null,
      destinationStationCode:
        pickString(root, ["destination_station_code", "destinationStationCode"]) ||
        destinationStop?.stationCode ||
        null,
      destinationStationName:
        pickString(root, ["destination_station_name", "destinationStationName"]) ||
        destinationStop?.stationName ||
        null,
    },
    stops,
    freshness: normalizeFreshness(root, meta),
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}

/**
 * Normalizes a RailCore train live status payload while preserving predicted vs confirmed
 * basis, null delays when unknown, and explicit schedule/live conflicts.
 */
export function normalizeTrainLive(payload, requestedTrainNumber) {
  const { root, meta } = extractEnvelope(payload);
  const rawStops = pickArray(root, ["stations", "stops", "route"], {
    fallbackStopScan: true,
    errorMessage: "Missing live stations list in RailCore response",
  });

  const conflicts = [];
  const freshness = normalizeFreshness(root, meta);
  const statusText = pickString(root, ["status_text", "statusText", "status"]);
  const cancellation = normalizeCancellation(root);
  const reportedTrainNumber = pickString(root, ["train_number", "trainNumber"]);

  if (
    reportedTrainNumber &&
    requestedTrainNumber &&
    reportedTrainNumber !== String(requestedTrainNumber)
  ) {
    conflicts.push({
      type: "IDENTIFIER_MISMATCH",
      field: "trainNumber",
      message: `Upstream trainNumber (${reportedTrainNumber}) does not match requested (${requestedTrainNumber})`,
      requested: String(requestedTrainNumber),
      reported: reportedTrainNumber,
    });
  }

  const seenStops = new Map();
  const isCancelled = Boolean(
    cancellation?.fullyCancelled === true ||
      (cancellation?.status && /^cancell?ed$/i.test(cancellation.status)) ||
      (statusText && /\bcancell?ed\b/i.test(statusText))
  );

  const stops = rawStops.map((rawStop, index) => {
    const base = normalizeStopBase(rawStop, index);
    const stopStatus = pickString(rawStop, ["status"]);
    const { arrival: liveArrival, departure: liveDeparture, timing } =
      extractLiveTimingsAndBasis(rawStop, stopStatus);

    const arrivalMinutes = pickOptionalNumber(rawStop, [
      "delay_arrival_minutes",
      "arrival_delay_minutes",
      "delayArrivalMinutes",
    ]);
    const departureMinutes = pickOptionalNumber(rawStop, [
      "delay_departure_minutes",
      "departure_delay_minutes",
      "delayDepartureMinutes",
    ]);
    const overallMinutes =
      pickOptionalNumber(rawStop, ["delay_minutes", "delayMinutes", "delay"]) ??
      arrivalMinutes ??
      departureMinutes ??
      null;

    checkTimingDelayConflict({
      scheduledTime: base.scheduled.arrival,
      liveTime: liveArrival,
      delayMinutes: arrivalMinutes ?? overallMinutes,
      kind: "arrival",
      identifier: base.stationCode,
      conflicts,
    });

    checkTimingDelayConflict({
      scheduledTime: base.scheduled.departure,
      liveTime: liveDeparture,
      delayMinutes: departureMinutes,
      kind: "departure",
      identifier: base.stationCode,
      conflicts,
    });

    if (
      timing.isConfirmedLive &&
      freshness.state &&
      STALE_FRESHNESS_STATES.has(freshness.state)
    ) {
      conflicts.push({
        type: "STALE_CONFIRMED_TIMING",
        identifier: base.stationCode,
        message: `Stop ${base.stationCode} reports ${timing.timingBasis} timing while feed freshness is ${freshness.state}`,
      });
    }

    if (isCancelled && timing.isConfirmedLive && (liveArrival || liveDeparture)) {
      conflicts.push({
        type: "STATUS_TIMING_CONFLICT",
        identifier: base.stationCode,
        message: `Train status is '${statusText || cancellation?.status}' while stop ${base.stationCode} reports confirmed live timing`,
      });
    }

    const previous = seenStops.get(base.stationCode);
    const timingSignature = `${base.scheduled.arrival}|${base.scheduled.departure}|${liveArrival}|${liveDeparture}`;
    if (previous && previous !== timingSignature) {
      conflicts.push({
        type: "DUPLICATE_STATION_CONFLICT",
        identifier: base.stationCode,
        message: `Conflicting entries present for station ${base.stationCode}`,
      });
    } else {
      seenStops.set(base.stationCode, timingSignature);
    }

    return {
      ...base,
      live: {
        arrival: liveArrival,
        departure: liveDeparture,
        ...timing,
      },
      delay: {
        arrivalMinutes,
        departureMinutes,
        overallMinutes,
      },
    };
  });

  return {
    train: {
      trainNumber: reportedTrainNumber || String(requestedTrainNumber),
      trainName: pickString(root, ["train_name", "trainName", "name"]),
      statusText,
      currentStationCode: pickString(root, [
        "current_station_code",
        "currentStationCode",
      ]),
      currentStationName: pickString(root, [
        "current_station_name",
        "currentStationName",
      ]),
    },
    stops,
    freshness,
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}

/**
 * Normalizes a RailCore station live board payload.
 */
export function normalizeStationLive(payload, requestedStationCode) {
  const { root, meta } = extractEnvelope(payload);
  const rawTrains = pickArray(
    root,
    ["trains", "board", "services", "departures", "arrivals"],
    {
      errorMessage: "Missing trains list in RailCore station live response",
    }
  );

  const conflicts = [];
  const freshness = normalizeFreshness(root, meta);
  const reportedStationCode = pickString(root, [
    "station_code",
    "stationCode",
    "code",
  ]);
  const expectedStationCode = String(requestedStationCode).toUpperCase();

  if (
    reportedStationCode &&
    reportedStationCode.toUpperCase() !== expectedStationCode
  ) {
    conflicts.push({
      type: "IDENTIFIER_MISMATCH",
      field: "stationCode",
      message: `Upstream stationCode (${reportedStationCode.toUpperCase()}) does not match requested (${expectedStationCode})`,
      requested: expectedStationCode,
      reported: reportedStationCode.toUpperCase(),
    });
  }

  const seenTrains = new Map();

  const trains = rawTrains.map((rawTrain, index) => {
    if (!isPlainObject(rawTrain)) {
      throw new UpstreamError(
        `Malformed train entry at index ${index} in RailCore station response`,
        502,
        "UPSTREAM_MALFORMED_RESPONSE"
      );
    }

    const trainNumber = pickString(rawTrain, [
      "train_number",
      "trainNumber",
      "number",
    ]);
    if (!trainNumber) {
      throw new UpstreamError(
        `Missing train_number at entry index ${index} in RailCore station response`,
        502,
        "UPSTREAM_MALFORMED_RESPONSE"
      );
    }

    const statusText = pickString(rawTrain, ["status_text", "statusText", "status"]);
    const cancellation = normalizeCancellation(rawTrain);
    const { arrival: liveArrival, departure: liveDeparture, timing } =
      extractLiveTimingsAndBasis(rawTrain, statusText);

    const scheduledArrival = pickString(rawTrain, [
      "sta",
      "scheduled_arrival",
      "scheduledArrival",
      "arrival_time",
      "arrivalTime",
    ]);
    const scheduledDeparture = pickString(rawTrain, [
      "std",
      "scheduled_departure",
      "scheduledDeparture",
      "departure_time",
      "departureTime",
    ]);

    const arrivalMinutes = pickOptionalNumber(rawTrain, [
      "delay_arrival_minutes",
      "arrival_delay_minutes",
      "delayArrivalMinutes",
    ]);
    const departureMinutes = pickOptionalNumber(rawTrain, [
      "delay_departure_minutes",
      "departure_delay_minutes",
      "delayDepartureMinutes",
    ]);
    const overallMinutes =
      pickOptionalNumber(rawTrain, ["delay_minutes", "delayMinutes", "delay"]) ??
      arrivalMinutes ??
      departureMinutes ??
      null;

    checkTimingDelayConflict({
      scheduledTime: scheduledArrival,
      liveTime: liveArrival,
      delayMinutes: arrivalMinutes ?? overallMinutes,
      kind: "arrival",
      identifier: trainNumber,
      conflicts,
    });

    checkTimingDelayConflict({
      scheduledTime: scheduledDeparture,
      liveTime: liveDeparture,
      delayMinutes: departureMinutes,
      kind: "departure",
      identifier: trainNumber,
      conflicts,
    });

    if (
      timing.isConfirmedLive &&
      freshness.state &&
      STALE_FRESHNESS_STATES.has(freshness.state)
    ) {
      conflicts.push({
        type: "STALE_CONFIRMED_TIMING",
        identifier: trainNumber,
        message: `Train ${trainNumber} reports ${timing.timingBasis} timing while feed freshness is ${freshness.state}`,
      });
    }

    const isCancelled = Boolean(
      cancellation?.fullyCancelled === true ||
        (cancellation?.status && /^cancell?ed$/i.test(cancellation.status)) ||
        (statusText && /\bcancell?ed\b/i.test(statusText))
    );
    if (isCancelled && timing.isConfirmedLive && (liveArrival || liveDeparture)) {
      conflicts.push({
        type: "STATUS_TIMING_CONFLICT",
        identifier: trainNumber,
        message: `Train ${trainNumber} status is '${statusText || cancellation?.status}' while reporting confirmed live timing`,
      });
    }

    const signature = `${scheduledArrival}|${scheduledDeparture}|${liveArrival}|${liveDeparture}`;
    const prev = seenTrains.get(trainNumber);
    if (prev && prev !== signature) {
      conflicts.push({
        type: "DUPLICATE_TRAIN_CONFLICT",
        identifier: trainNumber,
        message: `Conflicting board entries present for train ${trainNumber}`,
      });
    } else {
      seenTrains.set(trainNumber, signature);
    }

    return {
      trainNumber,
      trainName: pickString(rawTrain, ["train_name", "trainName", "name"]),
      platform: normalizePlatform(rawTrain),
      platformBasis: pickString(rawTrain, ["platform_basis", "platformBasis"]),
      confidence: pickString(rawTrain, ["confidence"]),
      lastReportedAt: pickString(rawTrain, ["last_reported_at", "lastReportedAt"]),
      scheduled: {
        arrival: scheduledArrival,
        departure: scheduledDeparture,
      },
      live: {
        arrival: liveArrival,
        departure: liveDeparture,
        ...timing,
      },
      delay: {
        arrivalMinutes,
        departureMinutes,
        overallMinutes,
      },
      statusText,
      cancellation,
    };
  });

  return {
    station: {
      stationCode: reportedStationCode
        ? reportedStationCode.toUpperCase()
        : expectedStationCode,
      stationName: pickString(root, ["station_name", "stationName", "name"]),
    },
    trains,
    freshness,
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}

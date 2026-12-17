import { ValidationError } from "../utils/errors.js";

const ISO_DATETIME_WITH_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const STALE_FRESHNESS_STATES = new Set(["STALE", "EXPIRED", "OUTDATED", "UNAVAILABLE"]);
const ESTIMATED_BASES = new Set(["ESTIMATED", "FORECAST", "EXPECTED", "APPROXIMATE"]);
const PREDICTED_BASES = new Set(["PREDICTED"]);
const DEFAULT_MINIMUM_TRANSFER_MINUTES = 10;
const DEFAULT_MAX_DATA_AGE_MINUTES = 30;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertNotRawRailcore(obj, role) {
  if (!isPlainObject(obj)) {
    return;
  }

  const rawMarkers = [
    "station_code",
    "train_number",
    "delay_arrival_minutes",
    "delay_departure_minutes",
    "timing_basis",
    "eta",
    "etd",
    "sta",
    "std",
  ];

  const hasRawKey = rawMarkers.some((key) =>
    Object.prototype.hasOwnProperty.call(obj, key)
  );
  const hasNormalizedMarker =
    isPlainObject(obj.scheduled) ||
    isPlainObject(obj.live) ||
    isPlainObject(obj.delay);

  if (hasRawKey && !hasNormalizedMarker) {
    throw new ValidationError(
      `Raw RailCore API payload is not allowed for ${role}; pass normalized RailCore data`,
      [
        {
          location: "body",
          field: role,
          message: `${role} must be normalized RailCore data`,
        },
      ]
    );
  }
}

function parseIsoTimestampMs(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError(`Missing or invalid timestamp for ${fieldName}`, [
      {
        location: "body",
        field: fieldName,
        message: `${fieldName} must be a non-empty ISO-8601 timestamp with date`,
      },
    ]);
  }

  const trimmed = value.trim();
  if (!ISO_DATETIME_WITH_DATE_REGEX.test(trimmed)) {
    throw new ValidationError(`Invalid timestamp format for ${fieldName}`, [
      {
        location: "body",
        field: fieldName,
        message: `${fieldName} must include full date and time (ISO-8601)`,
      },
    ]);
  }

  const ms = new Date(trimmed).getTime();
  if (Number.isNaN(ms)) {
    throw new ValidationError(`Invalid timestamp for ${fieldName}`, [
      {
        location: "body",
        field: fieldName,
        message: `${fieldName} must be a valid ISO-8601 timestamp`,
      },
    ]);
  }

  return { timestamp: trimmed, ms };
}

function validateBufferMinutes(minimumTransferMinutes) {
  if (
    typeof minimumTransferMinutes !== "number" ||
    !Number.isFinite(minimumTransferMinutes) ||
    minimumTransferMinutes < 0 ||
    minimumTransferMinutes > 1440
  ) {
    throw new ValidationError("Invalid transfer buffer", [
      {
        location: "body",
        field: "minimumTransferMinutes",
        message: "minimumTransferMinutes must be a number between 0 and 1440",
      },
    ]);
  }
  return minimumTransferMinutes;
}

function classifyLegTimingType(stop) {
  if (!isPlainObject(stop.live)) {
    return "scheduled";
  }

  const { isConfirmedLive, timingClassification, timingBasis } = stop.live;
  const basisUpper =
    typeof timingBasis === "string" ? timingBasis.trim().toUpperCase() : "";

  if (isConfirmedLive === true || timingClassification === "confirmed_live") {
    return "confirmed_live";
  }

  if (timingClassification === "scheduled") {
    return "scheduled";
  }

  if (ESTIMATED_BASES.has(basisUpper)) {
    return "estimated";
  }

  if (PREDICTED_BASES.has(basisUpper)) {
    return "predicted";
  }

  if (timingClassification === "predicted") {
    // e.g. RailCore station board timing_basis="LIVE" backed only by estimated_* fields
    return basisUpper === "LIVE" ? "estimated" : "predicted";
  }

  return "unknown";
}

function checkFreshness(freshness, maxDataAgeMinutes, referenceMs, role) {
  const issues = [];

  if (!isPlainObject(freshness)) {
    issues.push(`${role} data freshness metadata is missing`);
    return { isStale: true, issues };
  }

  const state =
    typeof freshness.state === "string" ? freshness.state.trim().toUpperCase() : null;

  if (!state) {
    issues.push(`${role} data freshness state is missing`);
    return { isStale: true, issues };
  }

  if (STALE_FRESHNESS_STATES.has(state)) {
    issues.push(`${role} feed freshness is ${state}`);
    return { isStale: true, issues };
  }

  if (freshness.retrievedAt) {
    const retrievedMs = new Date(freshness.retrievedAt).getTime();
    if (Number.isNaN(retrievedMs)) {
      issues.push(`${role} feed retrievedAt timestamp is invalid`);
      return { isStale: true, issues };
    }
    const ageMinutes = (referenceMs - retrievedMs) / 60000;
    if (ageMinutes > maxDataAgeMinutes) {
      issues.push(
        `${role} data is stale (${Math.round(ageMinutes)}m old, limit ${maxDataAgeMinutes}m)`
      );
      return { isStale: true, issues };
    }
  } else {
    issues.push(`${role} feed retrievedAt timestamp is missing`);
    return { isStale: true, issues };
  }

  return { isStale: false, issues };
}

function isCancelledLeg(leg, stop) {
  if (stop?.cancellation?.fullyCancelled === true) {
    return true;
  }
  const cancelStatus = stop?.cancellation?.status;
  if (typeof cancelStatus === "string" && /^cancell?ed$/i.test(cancelStatus)) {
    return true;
  }
  const statusText = leg?.train?.statusText || stop?.statusText;
  if (typeof statusText === "string" && /\bcancell?ed\b/i.test(statusText)) {
    return true;
  }
  return false;
}

function extractNormalizedLeg(legInput, role, kind, maxDataAgeMinutes, referenceMs) {
  if (!isPlainObject(legInput) || !isPlainObject(legInput.stop)) {
    throw new ValidationError(`Missing normalized ${role} stop data`, [
      {
        location: "body",
        field: role,
        message: `${role}.stop must be a normalized RailCore stop or station-board entry`,
      },
    ]);
  }

  assertNotRawRailcore(legInput, role);
  assertNotRawRailcore(legInput.stop, `${role}.stop`);

  const { stop } = legInput;
  const timingType = classifyLegTimingType(stop);
  const liveTimestamp = stop.live?.[kind] ?? null;
  const scheduledTimestamp = stop.scheduled?.[kind] ?? null;

  const selectedRawTimestamp =
    timingType === "scheduled"
      ? scheduledTimestamp ?? liveTimestamp
      : liveTimestamp ?? scheduledTimestamp;

  const { timestamp, ms } = parseIsoTimestampMs(
    selectedRawTimestamp,
    `${role}.${kind}`
  );

  // Extract delay without ever defaulting missing delay to 0
  let delayMinutes = null;
  if (isPlainObject(stop.delay)) {
    const specificKey = kind === "arrival" ? "arrivalMinutes" : "departureMinutes";
    if (
      typeof stop.delay[specificKey] === "number" &&
      Number.isFinite(stop.delay[specificKey])
    ) {
      delayMinutes = stop.delay[specificKey];
    } else if (
      typeof stop.delay.overallMinutes === "number" &&
      Number.isFinite(stop.delay.overallMinutes)
    ) {
      delayMinutes = stop.delay.overallMinutes;
    }
  }

  const missingDelay = timingType !== "scheduled" && delayMinutes === null;

  const conflicts = Array.isArray(legInput.conflicts) ? legInput.conflicts : [];
  const hasConflicts = Boolean(legInput.hasConflicts || conflicts.length > 0);

  const freshnessResult = checkFreshness(
    legInput.freshness,
    maxDataAgeMinutes,
    referenceMs,
    role
  );

  const stationCode =
    typeof legInput.stationCode === "string" && legInput.stationCode.trim()
      ? legInput.stationCode.trim().toUpperCase()
      : typeof stop.stationCode === "string" && stop.stationCode.trim()
        ? stop.stationCode.trim().toUpperCase()
        : null;

  const lowConfidence =
    typeof stop.confidence === "string" &&
    stop.confidence.trim().toLowerCase() === "low";

  return {
    role,
    timestamp,
    ms,
    timingType,
    delayMinutes,
    missingDelay,
    hasConflicts,
    conflicts,
    isStale: freshnessResult.isStale,
    freshnessIssues: freshnessResult.issues,
    stationCode,
    cancelled: isCancelledLeg(legInput, stop),
    lowConfidence,
  };
}

function resolveDataStatus({
  inboundTimingType,
  outboundTimingType,
  isStale,
  hasConflicts,
  hasMissingDelay,
  lowConfidence,
}) {
  if (isStale) return "stale";
  if (hasConflicts) return "conflicting";
  if (
    hasMissingDelay ||
    lowConfidence ||
    inboundTimingType === "unknown" ||
    outboundTimingType === "unknown" ||
    inboundTimingType === "scheduled" ||
    outboundTimingType === "scheduled"
  ) {
    return "insufficient";
  }
  if (inboundTimingType === "confirmed_live" && outboundTimingType === "confirmed_live") {
    return "confirmed";
  }
  return "unconfirmed";
}

function resolveConfidenceLevel({
  inboundTimingType,
  outboundTimingType,
  isStale,
  hasConflicts,
  hasMissingDelay,
  lowConfidence,
}) {
  if (isStale || hasConflicts || hasMissingDelay || lowConfidence) {
    return "low";
  }
  if (inboundTimingType === "unknown" || outboundTimingType === "unknown") {
    return "none";
  }
  if (inboundTimingType === "scheduled" || outboundTimingType === "scheduled") {
    return "low";
  }
  if (inboundTimingType === "confirmed_live" && outboundTimingType === "confirmed_live") {
    return "high";
  }
  return "medium";
}

function decideConnectionRisk({
  inbound,
  outbound,
  requiredBufferMinutes,
}) {
  const availableMinutes = (outbound.ms - inbound.ms) / 60000;
  const remainingBufferMinutes = availableMinutes - requiredBufferMinutes;
  const reasons = [];

  const isStale = inbound.isStale || outbound.isStale;
  const hasConflicts =
    inbound.hasConflicts ||
    outbound.hasConflicts ||
    Boolean(
      inbound.stationCode &&
        outbound.stationCode &&
        inbound.stationCode !== outbound.stationCode
    );
  const hasMissingDelay = inbound.missingDelay || outbound.missingDelay;
  const lowConfidence = inbound.lowConfidence || outbound.lowConfidence;

  if (inbound.cancelled) {
    reasons.push("Inbound train is cancelled");
  }
  if (outbound.cancelled) {
    reasons.push("Outbound train is cancelled");
  }

  if (inbound.stationCode && outbound.stationCode && inbound.stationCode !== outbound.stationCode) {
    reasons.push(
      `Transfer station mismatch between inbound (${inbound.stationCode}) and outbound (${outbound.stationCode})`
    );
  }

  for (const issue of [...inbound.freshnessIssues, ...outbound.freshnessIssues]) {
    reasons.push(issue);
  }

  for (const conflict of [...inbound.conflicts, ...outbound.conflicts]) {
    reasons.push(conflict.message || `Timing conflict detected (${conflict.type})`);
  }

  if (inbound.missingDelay) {
    reasons.push("Inbound arrival delay is missing (not assumed to be zero)");
  }
  if (outbound.missingDelay) {
    reasons.push("Outbound departure delay is missing (not assumed to be zero)");
  }

  if (inbound.lowConfidence) {
    reasons.push("Inbound timing confidence is low");
  }
  if (outbound.lowConfidence) {
    reasons.push("Outbound timing confidence is low");
  }

  const timingTypes = [inbound.timingType, outbound.timingType];
  const hasUnknownTiming = timingTypes.includes("unknown");
  const hasScheduledOnly = timingTypes.includes("scheduled");
  const hasEstimated = timingTypes.includes("estimated");
  const hasPredicted = timingTypes.includes("predicted");
  const bothConfirmedLive =
    inbound.timingType === "confirmed_live" &&
    outbound.timingType === "confirmed_live";

  if (hasUnknownTiming) {
    reasons.push("Timing basis is unknown for one or both trains");
  }
  if (hasScheduledOnly) {
    reasons.push("One or both trains only have scheduled timetable data without live updates");
  }
  if (hasEstimated) {
    reasons.push("Connection relies on estimated timings rather than confirmed live data");
  }
  if (hasPredicted) {
    reasons.push("Connection relies on predicted timings rather than confirmed live data");
  }

  let risk;

  if (isStale || hasConflicts) {
    risk = "UNKNOWN";
  } else if (inbound.cancelled || outbound.cancelled) {
    risk = "MISSED";
  } else if (hasMissingDelay || hasUnknownTiming || hasScheduledOnly || lowConfidence) {
    risk = "UNKNOWN";
  } else if (
    availableMinutes < 0 ||
    (availableMinutes === 0 && requiredBufferMinutes > 0)
  ) {
    risk = "MISSED";
    reasons.push(
      `Inbound arrives after or without sufficient time before outbound departure (available ${availableMinutes}m, required ${requiredBufferMinutes}m)`
    );
  } else if (remainingBufferMinutes <= 0) {
    risk = "AT_RISK";
    reasons.push(
      `Remaining transfer buffer (${remainingBufferMinutes}m) does not exceed required minimum (${requiredBufferMinutes}m)`
    );
  } else if (!bothConfirmedLive) {
    risk = "UNKNOWN";
    reasons.push(
      `Available buffer (${remainingBufferMinutes}m) is positive, but unconfirmed (${inbound.timingType}/${outbound.timingType}) timings lack live confirmation to mark SAFE`
    );
  } else {
    risk = "SAFE";
    reasons.push(
      `Confirmed live timings show ${remainingBufferMinutes}m buffer above the ${requiredBufferMinutes}m minimum transfer requirement`
    );
  }

  return {
    risk,
    availableMinutes,
    requiredBufferMinutes,
    remainingBufferMinutes,
    confidence: {
      level: resolveConfidenceLevel({
        inboundTimingType: inbound.timingType,
        outboundTimingType: outbound.timingType,
        isStale,
        hasConflicts,
        hasMissingDelay,
        lowConfidence,
      }),
      status: resolveDataStatus({
        inboundTimingType: inbound.timingType,
        outboundTimingType: outbound.timingType,
        isStale,
        hasConflicts,
        hasMissingDelay,
        lowConfidence,
      }),
      inboundTimingType: inbound.timingType,
      outboundTimingType: outbound.timingType,
      isStale,
      hasConflicts,
      hasMissingDelay,
    },
    details: {
      inboundArrival: inbound.timestamp,
      outboundDeparture: outbound.timestamp,
      inboundDelayMinutes: inbound.delayMinutes,
      outboundDelayMinutes: outbound.delayMinutes,
      stationCode: inbound.stationCode || outbound.stationCode || null,
    },
    reasons,
  };
}

/**
 * Evaluates connection feasibility from normalized RailCore leg data
 * (or validated ISO timestamps for direct manual risk checks).
 */
export function evaluateConnectionRisk(input = {}, options = {}) {
  if (!isPlainObject(input)) {
    throw new ValidationError("Connection risk input must be an object", [
      { location: "body", field: "body", message: "Input must be an object" },
    ]);
  }

  assertNotRawRailcore(input, "input");

  const minimumTransferMinutes = validateBufferMinutes(
    input.minimumTransferMinutes ??
      options.minimumTransferMinutes ??
      DEFAULT_MINIMUM_TRANSFER_MINUTES
  );

  const maxDataAgeMinutes =
    typeof (input.maxDataAgeMinutes ?? options.maxDataAgeMinutes) === "number" &&
    Number.isFinite(input.maxDataAgeMinutes ?? options.maxDataAgeMinutes) &&
    (input.maxDataAgeMinutes ?? options.maxDataAgeMinutes) > 0
      ? input.maxDataAgeMinutes ?? options.maxDataAgeMinutes
      : DEFAULT_MAX_DATA_AGE_MINUTES;

  const refDate = input.referenceTime ?? options.referenceTime ?? new Date();
  const referenceMs =
    refDate instanceof Date ? refDate.getTime() : new Date(refDate).getTime();

  if (Number.isNaN(referenceMs)) {
    throw new ValidationError("Invalid referenceTime", [
      { location: "body", field: "referenceTime", message: "Invalid referenceTime" },
    ]);
  }

  if (input.inbound !== undefined || input.outbound !== undefined) {
    const inbound = extractNormalizedLeg(
      input.inbound,
      "inbound",
      "arrival",
      maxDataAgeMinutes,
      referenceMs
    );
    const outbound = extractNormalizedLeg(
      input.outbound,
      "outbound",
      "departure",
      maxDataAgeMinutes,
      referenceMs
    );

    return decideConnectionRisk({
      inbound,
      outbound,
      requiredBufferMinutes: minimumTransferMinutes,
    });
  }

  // Direct timestamp mode (used by POST /api/v1/connections/risk when caller passes bare timestamps)
  const arrival = parseIsoTimestampMs(input.trainArrival, "trainArrival");
  const departure = parseIsoTimestampMs(input.trainDeparture, "trainDeparture");

  const availableMinutes = (departure.ms - arrival.ms) / 60000;
  const remainingBufferMinutes = availableMinutes - minimumTransferMinutes;

  const reasons = [];
  let risk;

  if (
    availableMinutes < 0 ||
    (availableMinutes === 0 && minimumTransferMinutes > 0)
  ) {
    risk = "MISSED";
    reasons.push(
      `Inbound arrives after or without sufficient time before outbound departure (available ${availableMinutes}m, required ${minimumTransferMinutes}m)`
    );
  } else {
    risk = "UNKNOWN";
    reasons.push(
      "Direct timestamp check lacks live RailCore confirmation, delay, and freshness metadata; cannot mark connection SAFE"
    );
    if (remainingBufferMinutes <= 0) {
      reasons.push(
        `Remaining transfer buffer (${remainingBufferMinutes}m) does not exceed required minimum (${minimumTransferMinutes}m)`
      );
    }
  }

  return {
    risk,
    availableMinutes,
    requiredBufferMinutes: minimumTransferMinutes,
    remainingBufferMinutes,
    confidence: {
      level: "none",
      inboundTimingType: "unknown",
      outboundTimingType: "unknown",
      isStale: true,
      hasConflicts: false,
      hasMissingDelay: true,
    },
    details: {
      inboundArrival: arrival.timestamp,
      outboundDeparture: departure.timestamp,
      inboundDelayMinutes: null,
      outboundDelayMinutes: null,
      stationCode: null,
    },
    reasons,
  };
}

/**
 * Alias preserved for existing callers.
 */
export function calculateConnectionRisk(input, options) {
  return evaluateConnectionRisk(input, options);
}

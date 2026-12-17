import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateConnectionRisk,
  evaluateConnectionRisk,
} from "../src/services/connectionRisk.service.js";
import {
  normalizeStationLive,
  normalizeTrainLive,
} from "../src/services/railcore.normalizer.js";
import { ValidationError } from "../src/utils/errors.js";

const REF_NOW = new Date("2026-12-17T16:30:00+05:30");

function makeNormalizedStopLeg({
  stationCode = "RTM",
  scheduledArrival = "2026-12-17T20:30:00+05:30",
  scheduledDeparture = "2026-12-17T21:00:00+05:30",
  liveArrival = "2026-12-17T20:40:00+05:30",
  liveDeparture = "2026-12-17T21:00:00+05:30",
  timingBasis = "CONFIRMED",
  timingClassification = "confirmed_live",
  isConfirmedLive = true,
  arrivalDelayMinutes = 10,
  departureDelayMinutes = 0,
  freshnessState = "FRESH",
  retrievedAt = "2026-12-17T16:25:00+05:30",
  conflicts = [],
  hasConflicts = false,
  confidence = undefined,
  cancellation = undefined,
  statusText = undefined,
} = {}) {
  return {
    freshness:
      freshnessState === null
        ? null
        : { state: freshnessState, retrievedAt },
    conflicts,
    hasConflicts,
    train: statusText ? { statusText } : undefined,
    stop: {
      stationCode,
      confidence,
      cancellation,
      scheduled: {
        arrival: scheduledArrival,
        departure: scheduledDeparture,
      },
      live:
        timingClassification === "none"
          ? undefined
          : {
              arrival: liveArrival,
              departure: liveDeparture,
              timingBasis,
              timingClassification,
              isConfirmedLive,
            },
      delay: {
        arrivalMinutes: arrivalDelayMinutes,
        departureMinutes: departureDelayMinutes,
        overallMinutes: arrivalDelayMinutes ?? departureDelayMinutes ?? null,
      },
    },
  };
}

test("normal confirmed-live connection with positive buffer is SAFE", () => {
  const result = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:40:00+05:30",
        arrivalDelayMinutes: 10,
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
        departureDelayMinutes: 0,
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(result.risk, "SAFE");
  assert.equal(result.availableMinutes, 20);
  assert.equal(result.requiredBufferMinutes, 10);
  assert.equal(result.remainingBufferMinutes, 10);
  assert.equal(result.confidence.level, "high");
  assert.equal(result.confidence.inboundTimingType, "confirmed_live");
  assert.equal(result.confidence.outboundTimingType, "confirmed_live");
  assert.equal(result.confidence.isStale, false);
  assert.equal(result.confidence.hasConflicts, false);
  assert.equal(result.confidence.hasMissingDelay, false);
  assert.ok(result.reasons.some((r) => r.includes("Confirmed live timings")));
});

test("configurable minimum transfer buffer determines SAFE vs AT_RISK", () => {
  const inbound = makeNormalizedStopLeg({
    liveArrival: "2026-12-17T20:45:00+05:30",
  });
  const outbound = makeNormalizedStopLeg({
    liveDeparture: "2026-12-17T21:00:00+05:30",
  });

  const safeResult = evaluateConnectionRisk(
    { inbound, outbound, minimumTransferMinutes: 10 },
    { referenceTime: REF_NOW }
  );
  assert.equal(safeResult.risk, "SAFE");
  assert.equal(safeResult.remainingBufferMinutes, 5);

  const exactBoundaryResult = evaluateConnectionRisk(
    { inbound, outbound, minimumTransferMinutes: 15 },
    { referenceTime: REF_NOW }
  );
  assert.equal(exactBoundaryResult.risk, "AT_RISK");
  assert.equal(exactBoundaryResult.remainingBufferMinutes, 0);

  const tightResult = evaluateConnectionRisk(
    { inbound, outbound, minimumTransferMinutes: 20 },
    { referenceTime: REF_NOW }
  );
  assert.equal(tightResult.risk, "AT_RISK");
  assert.equal(tightResult.remainingBufferMinutes, -5);
});

test("delayed inbound arriving after outbound departure is MISSED", () => {
  const result = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        scheduledArrival: "2026-12-17T20:30:00+05:30",
        liveArrival: "2026-12-17T21:10:00+05:30",
        arrivalDelayMinutes: 40,
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
        departureDelayMinutes: 0,
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(result.risk, "MISSED");
  assert.equal(result.availableMinutes, -10);
  assert.equal(result.remainingBufferMinutes, -20);
  assert.ok(result.reasons.some((r) => r.includes("after or without sufficient time")));
});

test("zero transfer minutes when buffer > 0 is MISSED", () => {
  const result = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({ liveArrival: "2026-12-17T21:00:00+05:30" }),
      outbound: makeNormalizedStopLeg({ liveDeparture: "2026-12-17T21:00:00+05:30" }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(result.risk, "MISSED");
  assert.equal(result.availableMinutes, 0);
});

test("cancelled train marks connection MISSED", () => {
  const result = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg(),
      outbound: makeNormalizedStopLeg({
        cancellation: { status: "CANCELLED", fullyCancelled: true },
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(result.risk, "MISSED");
  assert.ok(result.reasons.some((r) => r.includes("Outbound train is cancelled")));
});

test("predicted and estimated timings with positive buffer yield UNKNOWN (uncertainty, not AT_RISK or SAFE)", () => {
  const predictedResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:30:00+05:30",
        timingBasis: "PREDICTED",
        timingClassification: "predicted",
        isConfirmedLive: false,
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(predictedResult.risk, "UNKNOWN");
  assert.equal(predictedResult.remainingBufferMinutes, 20);
  assert.equal(predictedResult.confidence.inboundTimingType, "predicted");
  assert.equal(predictedResult.confidence.level, "medium");
  assert.equal(predictedResult.confidence.status, "unconfirmed");
  assert.ok(predictedResult.reasons.some((r) => r.includes("predicted timings")));

  const estimatedResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:30:00+05:30",
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
        timingBasis: "ESTIMATED",
        timingClassification: "predicted",
        isConfirmedLive: false,
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(estimatedResult.risk, "UNKNOWN");
  assert.equal(estimatedResult.remainingBufferMinutes, 20);
  assert.equal(estimatedResult.confidence.outboundTimingType, "estimated");
  assert.equal(estimatedResult.confidence.status, "unconfirmed");
  assert.ok(estimatedResult.reasons.some((r) => r.includes("estimated timings")));
});

test("predicted and estimated timings with insufficient buffer yield AT_RISK", () => {
  const tightPredicted = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:54:00+05:30",
        timingBasis: "PREDICTED",
        timingClassification: "predicted",
        isConfirmedLive: false,
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(tightPredicted.risk, "AT_RISK");
  assert.equal(tightPredicted.availableMinutes, 6);
  assert.equal(tightPredicted.remainingBufferMinutes, -4);

  const exactEstimated = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:50:00+05:30",
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
        timingBasis: "ESTIMATED",
        timingClassification: "predicted",
        isConfirmedLive: false,
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(exactEstimated.risk, "AT_RISK");
  assert.equal(exactEstimated.remainingBufferMinutes, 0);
});

test("stale cancellation falls back to UNKNOWN rather than MISSED", () => {
  const staleCancel = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        freshnessState: "STALE",
        cancellation: { status: "CANCELLED", fullyCancelled: true },
      }),
      outbound: makeNormalizedStopLeg(),
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(staleCancel.risk, "UNKNOWN");
  assert.equal(staleCancel.confidence.status, "stale");
});

test("scheduled-only and low-confidence timings yield UNKNOWN (never SAFE)", () => {
  const scheduledResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        timingClassification: "none",
        arrivalDelayMinutes: null,
      }),
      outbound: makeNormalizedStopLeg(),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(scheduledResult.risk, "UNKNOWN");
  assert.equal(scheduledResult.confidence.inboundTimingType, "scheduled");
  assert.ok(scheduledResult.reasons.some((r) => r.includes("scheduled timetable data")));

  const lowConfResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        timingBasis: "ESTIMATED",
        timingClassification: "predicted",
        isConfirmedLive: false,
        confidence: "low",
      }),
      outbound: makeNormalizedStopLeg(),
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(lowConfResult.risk, "UNKNOWN");
  assert.ok(lowConfResult.reasons.some((r) => r.includes("confidence is low")));
});

test("missing delay is never treated as zero and produces UNKNOWN", () => {
  const result = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        liveArrival: "2026-12-17T20:30:00+05:30",
        arrivalDelayMinutes: null,
        departureDelayMinutes: null,
      }),
      outbound: makeNormalizedStopLeg({
        liveDeparture: "2026-12-17T21:00:00+05:30",
      }),
      minimumTransferMinutes: 10,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(result.risk, "UNKNOWN");
  assert.equal(result.confidence.hasMissingDelay, true);
  assert.equal(result.details.inboundDelayMinutes, null);
  assert.ok(result.reasons.some((r) => r.includes("not assumed to be zero")));
});

test("stale feed state or aged retrievedAt produces UNKNOWN", () => {
  const staleStateResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({ freshnessState: "STALE" }),
      outbound: makeNormalizedStopLeg(),
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(staleStateResult.risk, "UNKNOWN");
  assert.equal(staleStateResult.confidence.isStale, true);
  assert.ok(staleStateResult.reasons.some((r) => r.includes("STALE")));

  const oldTimestampResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        retrievedAt: "2026-12-17T15:00:00+05:30", // 90m old
      }),
      outbound: makeNormalizedStopLeg(),
      maxDataAgeMinutes: 30,
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(oldTimestampResult.risk, "UNKNOWN");
  assert.equal(oldTimestampResult.confidence.isStale, true);
  assert.ok(oldTimestampResult.reasons.some((r) => r.includes("90m old")));
});

test("conflicting timing information or station mismatch produces UNKNOWN", () => {
  const upstreamConflictResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({
        hasConflicts: true,
        conflicts: [
          {
            type: "TIMING_DELAY_MISMATCH",
            message: "Reported arrival delay (0m) differs from delta (45m)",
          },
        ],
      }),
      outbound: makeNormalizedStopLeg(),
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(upstreamConflictResult.risk, "UNKNOWN");
  assert.equal(upstreamConflictResult.confidence.hasConflicts, true);

  const stationMismatchResult = evaluateConnectionRisk(
    {
      inbound: makeNormalizedStopLeg({ stationCode: "RTM" }),
      outbound: makeNormalizedStopLeg({ stationCode: "BRC" }),
    },
    { referenceTime: REF_NOW }
  );

  assert.equal(stationMismatchResult.risk, "UNKNOWN");
  assert.equal(stationMismatchResult.confidence.hasConflicts, true);
  assert.ok(stationMismatchResult.reasons.some((r) => r.includes("Transfer station mismatch")));
});

test("integrates directly with outputs from railcore.normalizer", () => {
  const inboundFeed = normalizeTrainLive(
    {
      data: {
        train_number: "69188",
        freshness: { state: "FRESH", retrieved_at: "2026-12-17T16:25:00+05:30" },
        stations: [
          {
            station_code: "RTM",
            station_name: "Ratlam Junction",
            stop_type: "DESTINATION",
            sta: "2026-12-17T18:00:00+05:30",
            actual_arrival: "2026-12-17T18:10:00+05:30",
            delay_arrival_minutes: 10,
            timing_basis: "ACTUAL",
          },
        ],
      },
    },
    "69188"
  );

  const outboundBoard = normalizeStationLive(
    {
      data: {
        station_code: "RTM",
        trains: [
          {
            train_number: "12951",
            scheduled_departure: "2026-12-17T18:30:00+05:30",
            estimated_departure: "2026-12-17T18:30:00+05:30",
            departure_delay_minutes: 0,
            status: "ON_ROUTE",
            timing_basis: "live",
          },
        ],
      },
      meta: {
        freshness: { mode: "live", retrieved_at: "2026-12-17T16:28:00+05:30" },
      },
    },
    "RTM"
  );

  const result = evaluateConnectionRisk(
    {
      inbound: {
        stop: inboundFeed.stops[0],
        train: inboundFeed.train,
        freshness: inboundFeed.freshness,
        conflicts: inboundFeed.conflicts,
        hasConflicts: inboundFeed.hasConflicts,
      },
      outbound: {
        stop: outboundBoard.trains[0],
        stationCode: outboundBoard.station.stationCode,
        freshness: outboundBoard.freshness,
        conflicts: outboundBoard.conflicts,
        hasConflicts: outboundBoard.hasConflicts,
      },
      minimumTransferMinutes: 15,
    },
    { referenceTime: REF_NOW }
  );

  // Outbound relies on estimated_departure (unconfirmed) with 20m available vs 15m required;
  // positive buffer under unconfirmed data yields UNKNOWN (data uncertainty, not AT_RISK or SAFE).
  assert.equal(result.risk, "UNKNOWN");
  assert.equal(result.availableMinutes, 20);
  assert.equal(result.remainingBufferMinutes, 5);
  assert.equal(result.confidence.status, "unconfirmed");
  assert.equal(result.confidence.inboundTimingType, "confirmed_live");
  assert.equal(result.confidence.outboundTimingType, "estimated");
});

test("rejects missing, invalid, bare-time timestamps, invalid buffers, and raw RailCore payloads", () => {
  assert.throws(
    () =>
      evaluateConnectionRisk({
        inbound: makeNormalizedStopLeg({ liveArrival: null, scheduledArrival: null }),
        outbound: makeNormalizedStopLeg(),
      }),
    (err) => err instanceof ValidationError && err.statusCode === 400
  );

  assert.throws(
    () =>
      evaluateConnectionRisk({
        inbound: makeNormalizedStopLeg({ liveArrival: "not-a-timestamp" }),
        outbound: makeNormalizedStopLeg(),
      }),
    (err) => err instanceof ValidationError
  );

  assert.throws(
    () =>
      evaluateConnectionRisk({
        inbound: makeNormalizedStopLeg({ liveArrival: "20:45" }),
        outbound: makeNormalizedStopLeg(),
      }),
    (err) => err instanceof ValidationError
  );

  assert.throws(
    () =>
      evaluateConnectionRisk({
        inbound: makeNormalizedStopLeg(),
        outbound: makeNormalizedStopLeg(),
        minimumTransferMinutes: -5,
      }),
    (err) => err instanceof ValidationError
  );

  assert.throws(
    () =>
      evaluateConnectionRisk({
        inbound: {
          stop: {
            station_code: "RTM",
            eta: "2026-12-17T20:45:00+05:30",
            timing_basis: "CONFIRMED",
          },
        },
        outbound: makeNormalizedStopLeg(),
      }),
    (err) => err instanceof ValidationError
  );

  assert.throws(
    () =>
      calculateConnectionRisk({
        trainArrival: "",
        trainDeparture: "2026-12-17T21:00:00+05:30",
      }),
    (err) => err instanceof ValidationError
  );
});

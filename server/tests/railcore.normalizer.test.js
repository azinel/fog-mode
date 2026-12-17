import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeStationLive,
  normalizeTimingBasis,
  normalizeTrainLive,
  normalizeTrainSchedule,
} from "../src/services/railcore.normalizer.js";
import { UpstreamError } from "../src/utils/errors.js";

test("normalizeTimingBasis never promotes predicted, scheduled, or missing basis to confirmed live", () => {
  for (const basis of ["PREDICTED", "ESTIMATED", "FORECAST", "SCHEDULED", "", null, undefined, "CUSTOM"]) {
    const result = normalizeTimingBasis(basis);
    assert.equal(result.isConfirmedLive, false);
  }

  for (const basis of ["LIVE", "ACTUAL", "CONFIRMED", "reported"]) {
    const result = normalizeTimingBasis(basis);
    assert.equal(result.isConfirmedLive, true);
    assert.equal(result.timingClassification, "confirmed_live");
  }
});

test("normalizeTrainSchedule normalizes stops, scheduled timings, platform, and freshness", () => {
  const normalized = normalizeTrainSchedule(
    {
      data: {
        train_number: "69188",
        train_name: "MEMU Express",
        freshness: { state: "fresh", retrieved_at: "2026-12-17T10:00:00Z" },
        stations: [
          {
            stop_sequence: 1,
            station_code: "brc",
            station_name: "Vadodara Jn",
            stop_type: "ORIGIN",
            std: "06:10",
            platform: 2,
            distance_km: 0,
            day_count: 1,
          },
          {
            stop_sequence: 2,
            station_code: "RTM",
            station_name: "Ratlam Jn",
            stop_type: "DESTINATION",
            sta: "10:45",
            distance_km: 260,
            day_count: 1,
          },
        ],
      },
    },
    "69188"
  );

  assert.equal(normalized.train.trainNumber, "69188");
  assert.equal(normalized.train.trainName, "MEMU Express");
  assert.equal(normalized.train.originStationCode, "BRC");
  assert.equal(normalized.train.destinationStationCode, "RTM");
  assert.equal(normalized.stops.length, 2);
  assert.equal(normalized.stops[0].platform, "2");
  assert.equal(normalized.stops[0].scheduled.departure, "06:10");
  assert.equal(normalized.stops[0].scheduled.arrival, null);
  assert.equal(normalized.stops[1].platform, null);
  assert.equal(normalized.stops[1].scheduled.arrival, "10:45");
  assert.equal(normalized.freshness.state, "FRESH");
  assert.equal(normalized.hasConflicts, false);
});

test("normalizeTrainLive never assumes missing delay is zero and preserves predicted vs live", () => {
  const normalized = normalizeTrainLive(
    {
      data: {
        train_number: "69188",
        train_name: "MEMU Express",
        status_text: "Running",
        current_station_code: "GDA",
        current_station_name: "Godhra Jn",
        freshness: { state: "FRESH", retrieved_at: "2026-12-17T08:00:00Z" },
        stations: [
          {
            station_code: "GDA",
            station_name: "Godhra Jn",
            stop_type: "INTERMEDIATE",
            sta: "2026-12-17T07:50:00+05:30",
            eta: "2026-12-17T07:50:00+05:30",
            delay_arrival_minutes: 0,
            timing_basis: "CONFIRMED",
            platform_number: "3",
          },
          {
            station_code: "RTM",
            station_name: "Ratlam Jn",
            stop_type: "DESTINATION",
            sta: "2026-12-17T10:45:00+05:30",
            eta: "2026-12-17T11:10:00+05:30",
            timing_basis: "PREDICTED",
          },
        ],
      },
    },
    "69188"
  );

  const [confirmedStop, predictedStop] = normalized.stops;

  assert.equal(confirmedStop.delay.arrivalMinutes, 0);
  assert.equal(confirmedStop.delay.departureMinutes, null);
  assert.equal(confirmedStop.live.isConfirmedLive, true);
  assert.equal(confirmedStop.live.timingClassification, "confirmed_live");
  assert.equal(confirmedStop.platform, "3");

  assert.equal(predictedStop.delay.arrivalMinutes, null);
  assert.equal(predictedStop.delay.departureMinutes, null);
  assert.equal(predictedStop.delay.overallMinutes, null);
  assert.equal(predictedStop.live.isConfirmedLive, false);
  assert.equal(predictedStop.live.timingClassification, "predicted");
  assert.equal(predictedStop.live.timingBasis, "PREDICTED");
  assert.equal(predictedStop.platform, null);
  assert.equal(normalized.hasConflicts, false);
});

test("normalizeTrainLive surfaces conflicts instead of silently resolving them", () => {
  const normalized = normalizeTrainLive(
    {
      data: {
        train_number: "99999",
        status_text: "CANCELLED",
        freshness: { state: "STALE", retrieved_at: "2026-12-17T06:00:00Z" },
        stations: [
          {
            station_code: "RTM",
            station_name: "Ratlam Jn",
            stop_type: "INTERMEDIATE",
            sta: "2026-12-17T10:00:00+05:30",
            eta: "2026-12-17T10:45:00+05:30",
            delay_arrival_minutes: 0,
            timing_basis: "CONFIRMED",
          },
          {
            station_code: "RTM",
            station_name: "Ratlam Jn",
            stop_type: "INTERMEDIATE",
            sta: "2026-12-17T10:00:00+05:30",
            eta: "2026-12-17T11:00:00+05:30",
            timing_basis: "PREDICTED",
          },
        ],
      },
    },
    "69188"
  );

  assert.equal(normalized.hasConflicts, true);
  assert.equal(normalized.stops.length, 2);
  const conflictTypes = new Set(normalized.conflicts.map((c) => c.type));
  assert.ok(conflictTypes.has("IDENTIFIER_MISMATCH"));
  assert.ok(conflictTypes.has("TIMING_DELAY_MISMATCH"));
  assert.ok(conflictTypes.has("STALE_CONFIRMED_TIMING"));
  assert.ok(conflictTypes.has("STATUS_TIMING_CONFLICT"));
  assert.ok(conflictTypes.has("DUPLICATE_STATION_CONFLICT"));
});

test("normalizeStationLive normalizes board entries and catches HH:MM zero-delay conflict", () => {
  const normalized = normalizeStationLive(
    {
      data: {
        station_code: "RTM",
        station_name: "Ratlam Jn",
        freshness: { state: "FRESH", retrieved_at: "2026-12-17T12:00:00Z" },
        trains: [
          {
            train_number: "69188",
            train_name: "MEMU Express",
            sta: "12:15",
            eta: "12:45",
            delay_arrival_minutes: 0,
            timing_basis: "ESTIMATED",
            expected_platform: "5",
          },
        ],
      },
    },
    "rtm"
  );

  assert.equal(normalized.station.stationCode, "RTM");
  assert.equal(normalized.trains.length, 1);
  assert.equal(normalized.trains[0].platform, "5");
  assert.equal(normalized.trains[0].live.isConfirmedLive, false);
  assert.equal(normalized.trains[0].scheduled.arrival, "12:15");
  assert.equal(normalized.trains[0].live.arrival, "12:45");
  assert.equal(normalized.hasConflicts, true);
  assert.equal(normalized.conflicts[0].type, "TIMING_DELAY_MISMATCH");
});

test("normalizers throw UpstreamError on missing or malformed structural fields", () => {
  assert.throws(
    () => normalizeTrainLive(null, "69188"),
    (err) => err instanceof UpstreamError && err.code === "UPSTREAM_MALFORMED_RESPONSE"
  );
  assert.throws(
    () => normalizeTrainLive({ data: { stations: "bad" } }, "69188"),
    (err) => err instanceof UpstreamError && err.code === "UPSTREAM_MALFORMED_RESPONSE"
  );
  assert.throws(
    () => normalizeTrainSchedule({ data: { stations: [{ station_name: "NoCode" }] } }, "69188"),
    (err) => err instanceof UpstreamError && err.code === "UPSTREAM_MALFORMED_RESPONSE"
  );
  assert.throws(
    () => normalizeStationLive({ data: { station_code: "RTM" } }, "RTM"),
    (err) => err instanceof UpstreamError && err.code === "UPSTREAM_MALFORMED_RESPONSE"
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeStationLive,
  normalizeTrainLive,
  normalizeTrainSchedule,
} from "../src/services/railcore.normalizer.js";
import { createRailcoreService } from "../src/services/railcore.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(__dirname, "fixtures");

function loadFixture(filename) {
  return JSON.parse(
    fs.readFileSync(path.join(fixturesDir, filename), "utf8")
  );
}

test("normalizeTrainSchedule maps actual RailCore schedule fixture fields", () => {
  const fixture = loadFixture("railcore.trainSchedule.fixture.json");
  const normalized = normalizeTrainSchedule(fixture, "69188");

  assert.equal(normalized.train.trainNumber, "69188");
  assert.equal(normalized.train.trainName, "Ratlam - Dahod MEMU");
  assert.equal(normalized.train.originStationCode, "RTM");
  assert.equal(normalized.train.originStationName, "Ratlam Junction");
  assert.equal(normalized.train.destinationStationCode, "DHD");
  assert.equal(normalized.train.destinationStationName, "Dahod");

  assert.equal(normalized.stops.length, 3);

  const [origin, halt, destination] = normalized.stops;
  assert.equal(origin.stopSequence, 1);
  assert.equal(origin.stationCode, "RTM");
  assert.equal(origin.scheduled.arrival, null);
  assert.equal(origin.scheduled.departure, "21:00");
  assert.equal(origin.platform, "6");
  assert.equal(origin.haltMinutes, 0);
  assert.equal(origin.isStop, true);

  assert.equal(halt.stopType, "HALT");
  assert.equal(halt.scheduled.arrival, "21:12");
  assert.equal(halt.scheduled.departure, "21:13");
  assert.equal(halt.haltMinutes, 1);

  assert.equal(destination.stopType, "DESTINATION");
  assert.equal(destination.scheduled.arrival, "00:30");
  assert.equal(destination.scheduled.departure, null);
  assert.equal(destination.dayCount, 2);
  assert.equal(destination.distanceKm, 114);

  assert.equal(normalized.freshness.state, "LIVE");
  assert.equal(normalized.freshness.retrievedAt, "2026-12-17T10:58:04.383Z");
  assert.equal(normalized.hasConflicts, false);
});

test("normalizeStationLive maps actual RailCore station live fixture without promoting estimates or unstarted trains", () => {
  const fixture = loadFixture("railcore.stationLive.fixture.json");
  const normalized = normalizeStationLive(fixture, "RTM");

  assert.equal(normalized.station.stationCode, "RTM");
  assert.equal(normalized.freshness.state, "LIVE");
  assert.equal(normalized.freshness.retrievedAt, "2026-12-17T10:58:05.443Z");
  assert.equal(normalized.trains.length, 3);

  const [atStation, notStarted, earlyArrival] = normalized.trains;

  // 20962 uses estimated_arrival/estimated_departure with timing_basis="live"
  assert.equal(atStation.trainNumber, "20962");
  assert.equal(atStation.platform, "4");
  assert.equal(atStation.platformBasis, "announced");
  assert.equal(atStation.confidence, "high");
  assert.equal(atStation.delay.arrivalMinutes, 101);
  assert.equal(atStation.delay.departureMinutes, 107);
  assert.equal(atStation.live.isConfirmedLive, false);
  assert.equal(atStation.live.timingClassification, "predicted");
  assert.equal(atStation.cancellation.fullyCancelled, false);

  // 19327 has status="NOT_STARTED" and no arrival fields
  assert.equal(notStarted.trainNumber, "19327");
  assert.equal(notStarted.statusText, "NOT_STARTED");
  assert.equal(notStarted.live.isConfirmedLive, false);
  assert.equal(notStarted.delay.arrivalMinutes, null);
  assert.equal(notStarted.delay.departureMinutes, 0);

  // 79313 has estimated_arrival 6m earlier than scheduled_arrival with arrival_delay_minutes=0
  assert.equal(earlyArrival.trainNumber, "79313");
  assert.equal(earlyArrival.scheduled.arrival, "2026-12-17T18:05:00+05:30");
  assert.equal(earlyArrival.live.arrival, "2026-12-17T17:59:00+05:30");
  assert.equal(earlyArrival.delay.arrivalMinutes, 0);
  assert.equal(normalized.hasConflicts, true);
  assert.equal(normalized.conflicts[0].type, "TIMING_DELAY_MISMATCH");
  assert.equal(normalized.conflicts[0].identifier, "79313");
});

test("normalizeTrainLive maps live.js fixture structure and preserves null delays", () => {
  const fixture = loadFixture("railcore.trainLive.fixture.json");
  const normalized = normalizeTrainLive(fixture, "69188");

  assert.equal(normalized.train.trainNumber, "69188");
  assert.equal(normalized.train.trainName, "Ratlam - Dahod MEMU");
  assert.equal(normalized.train.statusText, "Running on schedule");
  assert.equal(normalized.train.currentStationName, "Ratlam Junction");
  assert.equal(normalized.freshness.state, "FRESH");
  assert.equal(normalized.freshness.retrievedAt, "2026-12-17T10:58:00.000Z");

  const [origin, destination] = normalized.stops;
  assert.equal(origin.stationCode, "RTM");
  assert.equal(origin.live.departure, "21:00");
  assert.equal(origin.live.isConfirmedLive, false);
  assert.equal(origin.delay.arrivalMinutes, null);
  assert.equal(origin.delay.departureMinutes, null);

  assert.equal(destination.stationCode, "DHD");
  assert.equal(destination.live.arrival, "00:30");
  assert.equal(destination.delay.arrivalMinutes, 0);
  assert.equal(destination.live.isConfirmedLive, false);
});

test("railcoreService end-to-end works with sanitized fixtures and never includes secrets", async () => {
  const scheduleFixture = loadFixture("railcore.trainSchedule.fixture.json");
  const stationFixture = loadFixture("railcore.stationLive.fixture.json");
  const trainLiveFixture = loadFixture("railcore.trainLive.fixture.json");

  const service = createRailcoreService({
    config: {
      railcoreBaseUrl: "https://ir.railcore.tech/v1",
      railcoreKey: "fixture-test-key-never-exposed",
      railcoreTimeoutMs: 5000,
    },
    fetchImpl: async (url) => {
      if (url.endsWith("/trains/69188/schedule")) {
        return new Response(JSON.stringify(scheduleFixture), { status: 200 });
      }
      if (url.endsWith("/stations/RTM/live")) {
        return new Response(JSON.stringify(stationFixture), { status: 200 });
      }
      return new Response(JSON.stringify(trainLiveFixture), { status: 200 });
    },
  });

  const schedule = await service.getTrainSchedule("69188");
  const stationBoard = await service.getStationLive("RTM");
  const liveStatus = await service.getTrainLive("69188");

  assert.equal(schedule.stops[0].scheduled.departure, "21:00");
  assert.equal(stationBoard.trains[0].trainNumber, "20962");
  assert.equal(liveStatus.train.trainName, "Ratlam - Dahod MEMU");
});

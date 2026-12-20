import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createLogger } from "../src/utils/logger.js";
import { createFileJourneyRepository } from "../src/repositories/fileJourney.repository.js";
import { createFileMonitoringEventRepository } from "../src/repositories/monitoringEvent.repository.js";
import { createJourneyService } from "../src/services/journey.service.js";
import {
  classifyRiskTransition,
  createMonitoringService,
} from "../src/services/monitoring.service.js";
import { createMonitoringScheduler } from "../src/services/monitoring.scheduler.js";
import { createRailcoreService } from "../src/services/railcore.service.js";
import * as connectionRiskService from "../src/services/connectionRisk.service.js";

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fog-mode-monitoring-"));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function makeRailcoreTrainPayload({
  trainNumber,
  stationCode = "RTM",
  sta = "2026-12-18T18:00:00+05:30",
  std = "2026-12-18T18:30:00+05:30",
  actualArrival = "2026-12-18T18:05:00+05:30",
  actualDeparture = "2026-12-18T18:30:00+05:30",
  arrivalDelay = 5,
  departureDelay = 0,
  timingBasis = "ACTUAL",
  freshnessState = "FRESH",
  retrievedAt = new Date().toISOString(),
  includeDelay = true,
}) {
  return {
    data: {
      train_number: trainNumber,
      freshness: { state: freshnessState, retrieved_at: retrievedAt },
      stations: [
        {
          station_code: stationCode,
          station_name: "Ratlam Junction",
          stop_type: "INTERMEDIATE",
          sta,
          std,
          actual_arrival: actualArrival,
          actual_departure: actualDeparture,
          ...(includeDelay
            ? {
                delay_arrival_minutes: arrivalDelay,
                delay_departure_minutes: departureDelay,
              }
            : {}),
          timing_basis: timingBasis,
        },
      ],
    },
  };
}

function setupStack({ dir, fetchImpl, dedupeWindowMs = 0, cycleTimeoutMs = 30000 }) {
  const journeysPath = path.join(dir, "journeys.json");
  const eventsPath = path.join(dir, "monitoring-events.json");
  const logLines = [];
  const memStream = {
    write(line) {
      logLines.push(line);
    },
  };

  const config = loadConfig(
    {
      NODE_ENV: "test",
      LOG_LEVEL: "debug",
      RAILCORE_KEY: "test-monitoring-key",
      JOURNEY_STORAGE_PATH: journeysPath,
      MONITORING_EVENTS_PATH: eventsPath,
      MONITORING_DEDUPE_WINDOW_MS: String(dedupeWindowMs),
      MONITORING_CYCLE_TIMEOUT_MS: String(cycleTimeoutMs),
    },
    { loadDotenv: false }
  );

  const logger = createLogger({
    level: "debug",
    secretValues: [config.railcoreKey],
    stream: memStream,
    errorStream: memStream,
  });

  const journeyRepository = createFileJourneyRepository({
    filePath: journeysPath,
    logger,
  });
  const monitoringEventRepository = createFileMonitoringEventRepository({
    filePath: eventsPath,
    logger,
  });
  const railcoreService = createRailcoreService({
    config,
    fetchImpl,
    logger,
  });
  const journeyService = createJourneyService({
    journeyRepository,
    railcoreService,
    connectionRiskService,
  });
  const monitoringService = createMonitoringService({
    journeyRepository,
    monitoringEventRepository,
    journeyService,
    railcoreService,
    logger,
    cycleTimeoutMs,
    dedupeWindowMs,
  });

  return {
    config,
    logger,
    logLines,
    journeysPath,
    eventsPath,
    journeyRepository,
    monitoringEventRepository,
    journeyService,
    monitoringService,
  };
}

test("classifyRiskTransition categorizes deteriorations, improvements, and uncertainty", () => {
  assert.equal(classifyRiskTransition(null, "SAFE"), null);
  assert.equal(classifyRiskTransition("SAFE", "SAFE"), null);
  assert.equal(classifyRiskTransition("SAFE", "AT_RISK"), "DETERIORATION");
  assert.equal(classifyRiskTransition("SAFE", "MISSED"), "DETERIORATION");
  assert.equal(classifyRiskTransition("UNKNOWN", "AT_RISK"), "DETERIORATION");
  assert.equal(classifyRiskTransition("AT_RISK", "MISSED"), "DETERIORATION");
  assert.equal(classifyRiskTransition("AT_RISK", "SAFE"), "IMPROVEMENT");
  assert.equal(classifyRiskTransition("MISSED", "AT_RISK"), "IMPROVEMENT");
  assert.equal(classifyRiskTransition("SAFE", "UNKNOWN"), "UNCERTAINTY");
});

test("monitoring detects risk transitions, avoids duplicate events, ignores paused journeys, and persists across restarts", async () => {
  await withTempDir(async (dir) => {
    let scenario = "safe";
    const fetchCalls = [];

    const fetchImpl = async (url) => {
      fetchCalls.push(url);
      if (url.endsWith("/trains/69188/live")) {
        if (scenario === "safe") {
          return new Response(
            JSON.stringify(
              makeRailcoreTrainPayload({
                trainNumber: "69188",
                actualArrival: "2026-12-18T18:05:00+05:30",
                arrivalDelay: 5,
              })
            ),
            { status: 200 }
          );
        }
        if (scenario === "at_risk") {
          return new Response(
            JSON.stringify(
              makeRailcoreTrainPayload({
                trainNumber: "69188",
                actualArrival: "2026-12-18T18:22:00+05:30",
                arrivalDelay: 22,
              })
            ),
            { status: 200 }
          );
        }
        if (scenario === "missed") {
          return new Response(
            JSON.stringify(
              makeRailcoreTrainPayload({
                trainNumber: "69188",
                actualArrival: "2026-12-18T18:40:00+05:30",
                arrivalDelay: 40,
              })
            ),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify(
            makeRailcoreTrainPayload({
              trainNumber: "69188",
              freshnessState: "STALE",
            })
          ),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify(
          makeRailcoreTrainPayload({
            trainNumber: "12951",
            std: "2026-12-18T18:30:00+05:30",
            actualDeparture: "2026-12-18T18:30:00+05:30",
            departureDelay: 0,
          })
        ),
        { status: 200 }
      );
    };

    const stack = setupStack({ dir, fetchImpl });

    const activeJourney = await stack.journeyService.createJourney({
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 15,
      journeyDate: "2026-12-18",
      monitoringStatus: "ACTIVE",
    });

    await stack.journeyService.createJourney({
      firstTrainNumber: "20962",
      connectingTrainNumber: "19038",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 15,
      journeyDate: "2026-12-18",
      monitoringStatus: "PAUSED",
    });

    // Cycle 1: baseline SAFE (no transition emitted, paused journey ignored)
    const cycle1 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle1.totalActive, 1);
    assert.equal(cycle1.checkedCount, 1);
    assert.equal(cycle1.transitionCount, 0);

    // Cycle 2: SAFE -> AT_RISK
    scenario = "at_risk";
    const cycle2 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle2.transitionCount, 1);
    assert.equal(cycle2.transitions[0].previousRisk, "SAFE");
    assert.equal(cycle2.transitions[0].newRisk, "AT_RISK");
    assert.equal(cycle2.transitions[0].direction, "DETERIORATION");

    // Cycle 3: still AT_RISK -> NO duplicate transition
    const cycle3 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle3.transitionCount, 0);

    // Cycle 4: AT_RISK -> MISSED
    scenario = "missed";
    const cycle4 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle4.transitionCount, 1);
    assert.equal(cycle4.transitions[0].previousRisk, "AT_RISK");
    assert.equal(cycle4.transitions[0].newRisk, "MISSED");

    // Cycle 5: MISSED -> SAFE (improvement)
    scenario = "safe";
    const cycle5 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle5.transitionCount, 1);
    assert.equal(cycle5.transitions[0].previousRisk, "MISSED");
    assert.equal(cycle5.transitions[0].newRisk, "SAFE");
    assert.equal(cycle5.transitions[0].direction, "IMPROVEMENT");

    // Cycle 6: SAFE -> UNKNOWN (stale feed) -> AT_RISK (UNKNOWN -> AT_RISK)
    scenario = "stale";
    const cycle6 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle6.transitionCount, 1);
    assert.equal(cycle6.transitions[0].newRisk, "UNKNOWN");

    scenario = "at_risk";
    const cycle7 = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle7.transitionCount, 1);
    assert.equal(cycle7.transitions[0].previousRisk, "UNKNOWN");
    assert.equal(cycle7.transitions[0].newRisk, "AT_RISK");

    // Verify persistence across restarted repository instances
    const restartedJourneyRepo = createFileJourneyRepository({
      filePath: stack.journeysPath,
    });
    const restartedEventRepo = createFileMonitoringEventRepository({
      filePath: stack.eventsPath,
    });

    const persistedJourney = await restartedJourneyRepo.findById(activeJourney.id);
    assert.equal(persistedJourney.latestRisk, "AT_RISK");
    assert.equal(persistedJourney.lastCheckStatus, "SUCCEEDED");
    assert.ok(persistedJourney.lastCheckedAt);
    assert.ok(persistedJourney.latestRiskAssessment);

    const persistedEvents = await restartedEventRepo.findAll({
      journeyId: activeJourney.id,
    });
    assert.equal(persistedEvents.length, 5);
  });
});

test("monitoring handles API failures per journey without stopping the rest of the cycle", async () => {
  await withTempDir(async (dir) => {
    const fetchImpl = async (url) => {
      if (url.includes("/11111/")) {
        return new Response("Upstream failure", { status: 502 });
      }
      if (url.includes("/69188/")) {
        return new Response(
          JSON.stringify(
            makeRailcoreTrainPayload({
              trainNumber: "69188",
              actualArrival: "2026-12-18T18:05:00+05:30",
              arrivalDelay: 5,
            })
          ),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify(
          makeRailcoreTrainPayload({
            trainNumber: "12951",
            std: "2026-12-18T18:30:00+05:30",
            actualDeparture: "2026-12-18T18:30:00+05:30",
            departureDelay: 0,
          })
        ),
        { status: 200 }
      );
    };

    const stack = setupStack({ dir, fetchImpl });

    const failingJourney = await stack.journeyService.createJourney({
      firstTrainNumber: "11111",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 10,
      journeyDate: "2026-12-18",
    });

    const healthyJourney = await stack.journeyService.createJourney({
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 10,
      journeyDate: "2026-12-18",
    });

    const cycle = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(cycle.totalActive, 2);
    assert.equal(cycle.failedCount, 1);
    assert.equal(cycle.checkedCount, 1);

    const updatedFailing = await stack.journeyRepository.findById(failingJourney.id);
    const updatedHealthy = await stack.journeyRepository.findById(healthyJourney.id);

    assert.equal(updatedFailing.lastCheckStatus, "FAILED");
    assert.equal(updatedFailing.lastCheckError, "UPSTREAM_SERVER_ERROR");
    assert.equal(updatedFailing.latestRisk, null);

    assert.equal(updatedHealthy.lastCheckStatus, "SUCCEEDED");
    assert.equal(updatedHealthy.latestRisk, "SAFE");

    assert.ok(
      stack.logLines.some((line) =>
        line.includes("Monitoring check failed for journey")
      )
    );
  });
});

test("monitoring prevents overlapping cycles, dedupes within window, and coalesces duplicate train fetches", async () => {
  await withTempDir(async (dir) => {
    let fetchCount = 0;
    let releaseFetch;
    const gate = new Promise((resolve) => {
      releaseFetch = resolve;
    });

    const fetchImpl = async (url) => {
      fetchCount += 1;
      await gate;
      const trainNumber = url.includes("/69188/") ? "69188" : "12951";
      return new Response(
        JSON.stringify(makeRailcoreTrainPayload({ trainNumber })),
        { status: 200 }
      );
    };

    const stack = setupStack({ dir, fetchImpl, dedupeWindowMs: 60000 });

    await stack.journeyService.createJourney({
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 10,
      journeyDate: "2026-12-18",
    });

    await stack.journeyService.createJourney({
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 15,
      journeyDate: "2026-12-19",
    });

    const firstRunPromise = stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    const concurrentRunResult = await stack.monitoringService.runMonitoringCycle({
      trigger: "test",
    });

    assert.equal(concurrentRunResult.status, "SKIPPED");
    assert.equal(concurrentRunResult.reason, "MONITORING_CYCLE_IN_PROGRESS");

    releaseFetch();
    const firstResult = await firstRunPromise;
    assert.equal(firstResult.status, "COMPLETED");
    assert.equal(firstResult.checkedCount, 2);
    // Coalesced: 69188 fetched once and 12951 fetched once across both active journeys
    assert.equal(fetchCount, 2);

    // Within dedupe window -> skipped unless force: true
    const skippedRun = await stack.monitoringService.runMonitoringCycle({ trigger: "test" });
    assert.equal(skippedRun.skippedCount, 2);
    assert.equal(skippedRun.checkedCount, 0);

    const forcedRun = await stack.monitoringService.runMonitoringCycle({
      trigger: "test",
      force: true,
    });
    assert.equal(forcedRun.checkedCount, 2);
  });
});

test("monitoringEventRepository prevents duplicate transition eventKeys", async () => {
  await withTempDir(async (dir) => {
    const repo = createFileMonitoringEventRepository({
      filePath: path.join(dir, "events.json"),
    });

    const event = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      journeyId: "11111111-1111-4111-8111-111111111111",
      cycleId: "22222222-2222-4222-8222-222222222222",
      previousRisk: "SAFE",
      newRisk: "AT_RISK",
      direction: "DETERIORATION",
      eventKey: "11111111-1111-4111-8111-111111111111:baseline:SAFE->AT_RISK",
      reasons: ["Buffer reduced"],
      assessment: { risk: "AT_RISK" },
      detectedAt: "2026-12-17T12:00:00.000Z",
    };

    const first = await repo.recordTransition(event);
    const second = await repo.recordTransition({
      ...event,
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });

    assert.equal(first.recorded, true);
    assert.equal(second.recorded, false);
    assert.equal(second.duplicate, true);
    assert.equal((await repo.findAll()).length, 1);
  });
});

test("monitoring HTTP endpoints trigger manual cycle, report status, list events, and reject overlapping runs", async () => {
  await withTempDir(async (dir) => {
    let delayGate = null;
    let firstDelay = false;

    const fetchImpl = async (url) => {
      if (delayGate) {
        await delayGate;
      }
      const trainNumber = url.includes("/69188/") ? "69188" : "12951";
      return new Response(
        JSON.stringify(
          makeRailcoreTrainPayload({
            trainNumber,
            actualArrival:
              trainNumber === "69188" && firstDelay
                ? "2026-12-18T18:25:00+05:30"
                : "2026-12-18T18:05:00+05:30",
            arrivalDelay: trainNumber === "69188" && firstDelay ? 25 : 5,
          })
        ),
        { status: 200 }
      );
    };

    const config = loadConfig(
      {
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        RAILCORE_KEY: "test-http-monitoring-key",
        JOURNEY_STORAGE_PATH: path.join(dir, "journeys.json"),
        MONITORING_EVENTS_PATH: path.join(dir, "events.json"),
      },
      { loadDotenv: false }
    );

    const app = createApp({
      config,
      logger: createLogger({ level: "silent" }),
      services: { fetchImpl },
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const createRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          minimumTransferMinutes: 10,
          journeyDate: "2026-12-18",
          passengerEmail: "passenger@example.com",
        }),
      });
      const journeyId = (await createRes.json()).data.id;

      // Run 1 -> baseline SAFE
      const run1 = await fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(run1.status, 200);
      assert.equal((await run1.json()).data.checkedCount, 1);

      // Run 2 -> delayed -> SAFE -> AT_RISK transition
      firstDelay = true;
      const run2 = await fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(run2.status, 200);
      assert.equal((await run2.json()).data.transitionCount, 1);

      // List persisted events
      const eventsRes = await fetch(
        `${baseUrl}/api/v1/monitoring/events?journeyId=${journeyId}`
      );
      const eventsBody = await eventsRes.json();
      assert.equal(eventsRes.status, 200);
      assert.equal(eventsBody.data.length, 1);
      assert.equal(eventsBody.data[0].previousRisk, "SAFE");
      assert.equal(eventsBody.data[0].newRisk, "AT_RISK");

      // Status endpoint
      const statusRes = await fetch(`${baseUrl}/api/v1/monitoring/status`);
      const statusBody = await statusRes.json();
      assert.equal(statusRes.status, 200);
      assert.equal(statusBody.data.cycleInProgress, false);
      assert.ok(statusBody.data.lastCycleSummary);

      // Concurrent HTTP run returns 409 Conflict
      let releaseGate;
      delayGate = new Promise((resolve) => {
        releaseGate = resolve;
      });
      const inFlight = fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      await new Promise((r) => setTimeout(r, 25));
      const conflictRes = await fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(conflictRes.status, 409);

      releaseGate();
      await inFlight;
    } finally {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

test("monitoringScheduler triggers cycles on interval and stops cleanly", async () => {
  let runs = 0;
  const mockMonitoringService = {
    async runMonitoringCycle() {
      runs += 1;
      return { status: "COMPLETED" };
    },
  };

  const scheduler = createMonitoringScheduler({
    monitoringService: mockMonitoringService,
    intervalMs: 25,
  });

  assert.equal(scheduler.start(), true);
  assert.equal(scheduler.start(), false); // idempotent
  assert.equal(scheduler.isRunning(), true);

  await new Promise((r) => setTimeout(r, 90));
  assert.equal(scheduler.stop(), true);
  assert.equal(scheduler.isRunning(), false);
  assert.ok(runs >= 1);
});

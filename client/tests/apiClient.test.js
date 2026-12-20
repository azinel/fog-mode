import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApiError, createApiClient } from "../src/api/client.js";
import { createApp } from "../../server/src/app.js";
import { loadConfig } from "../../server/src/config/env.js";
import { createLogger } from "../../server/src/utils/logger.js";

test("apiClient surfaces structured ApiError on error responses and network failures", async () => {
  const errClient = createApiClient({
    baseUrl: "http://localhost:3000",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "CONFLICT",
            message: "Duplicate journey",
            requestId: "req-1",
          },
        }),
        { status: 409 }
      ),
  });

  await assert.rejects(
    () => errClient.createJourney({}),
    (err) =>
      err instanceof ApiError &&
      err.status === 409 &&
      err.code === "CONFLICT" &&
      err.requestId === "req-1"
  );

  const netClient = createApiClient({
    baseUrl: "http://localhost:3000",
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });

  await assert.rejects(
    () => netClient.getHealth(),
    (err) => err instanceof ApiError && err.code === "NETWORK_ERROR"
  );
});

test("apiClient integrates end-to-end with the Express backend", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "fog-mode-fe-int-"));

  const fetchImpl = async (url) => {
    const nowIso = new Date().toISOString();
    const isInbound = url.includes("/69188/");
    return new Response(
      JSON.stringify({
        data: {
          train_number: isInbound ? "69188" : "12951",
          freshness: { state: "FRESH", retrieved_at: nowIso },
          stations: [
            {
              station_code: "RTM",
              station_name: "Ratlam Junction",
              stop_type: "INTERMEDIATE",
              sta: "2026-12-18T18:00:00+05:30",
              std: "2026-12-18T18:30:00+05:30",
              actual_arrival: "2026-12-18T18:05:00+05:30",
              actual_departure: "2026-12-18T18:30:00+05:30",
              delay_arrival_minutes: 5,
              delay_departure_minutes: 0,
              timing_basis: "ACTUAL",
            },
          ],
        },
      }),
      { status: 200 }
    );
  };

  const config = loadConfig(
    {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      RAILCORE_KEY: "fe-integration-secret",
      JOURNEY_STORAGE_PATH: path.join(tempDir, "journeys.json"),
      MONITORING_EVENTS_PATH: path.join(tempDir, "events.json"),
      NOTIFICATIONS_STORAGE_PATH: path.join(tempDir, "notifications.json"),
      LOCAL_NOTIFICATIONS_PATH: path.join(tempDir, "delivered.json"),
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

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const client = createApiClient({ baseUrl });

    const health = await client.getHealth();
    assert.equal(health.status, "ok");

    const created = await client.createJourney({
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      journeyDate: "2026-12-18",
      minimumTransferMinutes: 15,
      passengerEmail: "passenger@example.com",
    });
    assert.equal(created.interchangeStationCode, "RTM");

    const list = await client.listJourneys();
    assert.equal(list.length, 1);

    const detail = await client.getJourney(created.id, { includeRisk: true });
    assert.equal(detail.riskAssessment.risk, "SAFE");

    const paused = await client.updateJourney(created.id, {
      monitoringStatus: "PAUSED",
    });
    assert.equal(paused.monitoringStatus, "PAUSED");

    const monitoring = await client.getMonitoringStatus();
    assert.equal(typeof monitoring.enabled, "boolean");

    const cycle = await client.runMonitoringCycle(true);
    assert.equal(cycle.status, "COMPLETED");

    const notifications = await client.listNotifications();
    assert.ok(Array.isArray(notifications));

    const deleted = await client.deleteJourney(created.id);
    assert.equal(deleted.deleted, true);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

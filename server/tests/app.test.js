import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/utils/logger.js";
import { loadConfig } from "../src/config/env.js";

const TEST_SECRET = "test-secret-railcore-key-do-not-leak";

function createTestContext(fetchImpl) {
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
      RAILCORE_KEY: TEST_SECRET,
      RAILCORE_BASE_URL: "https://ir.railcore.tech/v1",
      CORS_ORIGIN: "https://example.com",
    },
    { loadDotenv: false }
  );

  const logger = createLogger({
    level: config.logLevel,
    secretValues: [config.railcoreKey],
    stream: memStream,
    errorStream: memStream,
  });

  const app = createApp({
    config,
    logger,
    services: { fetchImpl },
  });

  return { app, logLines };
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("GET /health and /api/v1/health return 200 with security headers", async () => {
  const { app, logLines } = createTestContext();

  await withServer(app, async (baseUrl) => {
    for (const path of ["/health", "/api/v1/health"]) {
      const res = await fetch(`${baseUrl}${path}`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.equal(body.status, "ok");
      assert.equal(body.service, "fog-mode-server");
      assert.equal(body.environment, "test");
      assert.equal(typeof body.uptimeSeconds, "number");
      assert.ok(body.timestamp);
      assert.ok(res.headers.get("x-request-id"));
      assert.equal(res.headers.get("x-powered-by"), null);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
  });

  const loggedPaths = logLines.map((line) => JSON.parse(line).path);
  assert.deepEqual(loggedPaths, ["/health", "/api/v1/health"]);
});

test("POST /api/v1/connections/risk validates input and returns structured Phase 3 risk analysis", async () => {
  const { app } = createTestContext();

  await withServer(app, async (baseUrl) => {
    const bareRes = await fetch(`${baseUrl}/api/v1/connections/risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trainArrival: "2026-12-17T20:45:00+05:30",
        trainDeparture: "2026-12-17T21:00:00+05:30",
        minimumTransferMinutes: 10,
      }),
    });
    const bareBody = await bareRes.json();
    assert.equal(bareRes.status, 200);
    assert.equal(bareBody.data.risk, "UNKNOWN");
    assert.equal(bareBody.data.availableMinutes, 15);
    assert.equal(bareBody.data.requiredBufferMinutes, 10);
    assert.equal(bareBody.data.remainingBufferMinutes, 5);
    assert.ok(Array.isArray(bareBody.data.reasons));
    assert.ok(bareBody.data.reasons.length > 0);

    const nowIso = new Date().toISOString();
    const normalizedRes = await fetch(`${baseUrl}/api/v1/connections/risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        minimumTransferMinutes: 10,
        inbound: {
          freshness: { state: "FRESH", retrievedAt: nowIso },
          conflicts: [],
          hasConflicts: false,
          stop: {
            stationCode: "RTM",
            scheduled: { arrival: "2026-12-17T20:40:00+05:30" },
            live: {
              arrival: "2026-12-17T20:45:00+05:30",
              timingBasis: "CONFIRMED",
              timingClassification: "confirmed_live",
              isConfirmedLive: true,
            },
            delay: { arrivalMinutes: 5, departureMinutes: null, overallMinutes: 5 },
          },
        },
        outbound: {
          freshness: { state: "FRESH", retrievedAt: nowIso },
          conflicts: [],
          hasConflicts: false,
          stop: {
            stationCode: "RTM",
            scheduled: { departure: "2026-12-17T21:00:00+05:30" },
            live: {
              departure: "2026-12-17T21:00:00+05:30",
              timingBasis: "ACTUAL",
              timingClassification: "confirmed_live",
              isConfirmedLive: true,
            },
            delay: { arrivalMinutes: null, departureMinutes: 0, overallMinutes: 0 },
          },
        },
      }),
    });
    const normalizedBody = await normalizedRes.json();
    assert.equal(normalizedRes.status, 200);
    assert.equal(normalizedBody.data.risk, "SAFE");
    assert.equal(normalizedBody.data.remainingBufferMinutes, 5);
    assert.equal(normalizedBody.data.confidence.level, "high");

    const unknownFieldRes = await fetch(`${baseUrl}/api/v1/connections/risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trainArrival: "2026-12-17T20:45:00+05:30",
        trainDeparture: "2026-12-17T21:00:00+05:30",
        extra: "not-allowed",
      }),
    });
    const unknownBody = await unknownFieldRes.json();
    assert.equal(unknownFieldRes.status, 400);
    assert.equal(unknownBody.error.code, "VALIDATION_ERROR");

    const invalidJsonRes = await fetch(`${baseUrl}/api/v1/connections/risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    const invalidJsonBody = await invalidJsonRes.json();
    assert.equal(invalidJsonRes.status, 400);
    assert.equal(invalidJsonBody.error.code, "INVALID_JSON");
  });
});

test("Train and station endpoints return normalized data, validate params, and never leak secrets", async () => {
  let capturedHeaders = null;
  let capturedUrl = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;

    if (url.endsWith("/trains/69188/live")) {
      return new Response(
        JSON.stringify({
          data: {
            train_number: "69188",
            train_name: "MEMU Express",
            status_text: "Running",
            freshness: { state: "FRESH", retrieved_at: "2026-12-17T10:00:00Z" },
            stations: [
              {
                station_code: "RTM",
                station_name: "Ratlam Jn",
                stop_type: "DESTINATION",
                sta: "2026-12-17T10:45:00+05:30",
                eta: "2026-12-17T11:05:00+05:30",
                timing_basis: "PREDICTED",
                platform: "4",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.endsWith("/trains/69188/schedule")) {
      return new Response(
        JSON.stringify({
          data: {
            train_number: "69188",
            train_name: "MEMU Express",
            stations: [
              {
                station_code: "BRC",
                station_name: "Vadodara Jn",
                stop_type: "ORIGIN",
                std: "06:10",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        data: {
          station_code: "RTM",
          station_name: "Ratlam Jn",
          freshness: { state: "FRESH", retrieved_at: "2026-12-17T10:00:00Z" },
          trains: [
            {
              train_number: "69188",
              train_name: "MEMU Express",
              sta: "10:45",
              eta: "11:05",
              delay_arrival_minutes: 20,
              timing_basis: "ESTIMATED",
            },
          ],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const { app, logLines } = createTestContext(mockFetch);

  await withServer(app, async (baseUrl) => {
    const trainRes = await fetch(`${baseUrl}/api/v1/trains/69188/live`);
    const trainBody = await trainRes.json();

    assert.equal(trainRes.status, 200);
    assert.equal(trainBody.data.train.trainNumber, "69188");
    assert.equal(trainBody.data.stops[0].live.isConfirmedLive, false);
    assert.equal(trainBody.data.stops[0].live.timingClassification, "predicted");
    assert.equal(trainBody.data.stops[0].delay.arrivalMinutes, null);
    assert.equal(trainBody.data.stops[0].platform, "4");
    assert.equal(capturedUrl, "https://ir.railcore.tech/v1/trains/69188/live");
    assert.equal(capturedHeaders["X-RailCore-Key"], TEST_SECRET);

    const scheduleRes = await fetch(`${baseUrl}/api/v1/trains/69188/schedule`);
    const scheduleBody = await scheduleRes.json();
    assert.equal(scheduleRes.status, 200);
    assert.equal(scheduleBody.data.stops[0].stationCode, "BRC");
    assert.equal(scheduleBody.data.stops[0].scheduled.departure, "06:10");

    const stationRes = await fetch(`${baseUrl}/api/v1/stations/rtm/live`);
    const stationBody = await stationRes.json();
    assert.equal(stationRes.status, 200);
    assert.equal(capturedUrl, "https://ir.railcore.tech/v1/stations/RTM/live");
    assert.equal(stationBody.data.station.stationCode, "RTM");
    assert.equal(stationBody.data.trains[0].live.isConfirmedLive, false);

    const badTrainRes = await fetch(`${baseUrl}/api/v1/trains/abc/live`);
    const badTrainBody = await badTrainRes.json();
    assert.equal(badTrainRes.status, 400);
    assert.equal(badTrainBody.error.code, "VALIDATION_ERROR");

    const notFoundRes = await fetch(`${baseUrl}/api/v1/does-not-exist`);
    const notFoundBody = await notFoundRes.json();
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundBody.error.code, "NOT_FOUND");
  });

  const allLogs = logLines.join("");
  assert.equal(allLogs.includes(TEST_SECRET), false);
});

test("Upstream rate limits, 5xx errors, invalid JSON, and malformed payloads are handled safely", async () => {
  let nextResponse = () => new Response("Rate limit", { status: 429, headers: { "Retry-After": "30" } });
  const { app, logLines } = createTestContext(async () => nextResponse());

  await withServer(app, async (baseUrl) => {
    const rateRes = await fetch(`${baseUrl}/api/v1/trains/69188/live`);
    const rateBody = await rateRes.json();
    assert.equal(rateRes.status, 429);
    assert.equal(rateRes.headers.get("retry-after"), "30");
    assert.equal(rateBody.error.code, "UPSTREAM_RATE_LIMITED");

    nextResponse = () => new Response("<html>Upstream Error</html>", { status: 500 });
    const err5xxRes = await fetch(`${baseUrl}/api/v1/trains/69188/schedule`);
    const err5xxBody = await err5xxRes.json();
    assert.equal(err5xxRes.status, 502);
    assert.equal(err5xxBody.error.code, "UPSTREAM_SERVER_ERROR");

    nextResponse = () => new Response("not-json", { status: 200 });
    const invalidJsonRes = await fetch(`${baseUrl}/api/v1/stations/RTM/live`);
    const invalidJsonBody = await invalidJsonRes.json();
    assert.equal(invalidJsonRes.status, 502);
    assert.equal(invalidJsonBody.error.code, "UPSTREAM_INVALID_RESPONSE");

    nextResponse = () => new Response(JSON.stringify({ data: { station_code: "RTM" } }), { status: 200 });
    const malformedRes = await fetch(`${baseUrl}/api/v1/stations/RTM/live`);
    const malformedBody = await malformedRes.json();
    assert.equal(malformedRes.status, 502);
    assert.equal(malformedBody.error.code, "UPSTREAM_MALFORMED_RESPONSE");
  });

  const allLogs = logLines.join("");
  assert.equal(allLogs.includes(TEST_SECRET), false);
});

test("Upstream errors containing secrets are scrubbed from logs and hidden from responses", async () => {
  const failingFetch = async () => {
    throw new Error(`Connection refused while using key ${TEST_SECRET}`);
  };

  const { app, logLines } = createTestContext(failingFetch);

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/trains/69188/schedule`);
    const rawText = await res.text();
    const parsed = JSON.parse(rawText);

    assert.equal(res.status, 502);
    assert.equal(parsed.error.code, "UPSTREAM_UNREACHABLE");
    assert.equal(rawText.includes(TEST_SECRET), false);
  });

  const allLogs = logLines.join("");
  assert.equal(allLogs.includes(TEST_SECRET), false);
});

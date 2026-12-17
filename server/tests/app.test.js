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

test("POST /api/v1/connections/risk validates input and returns risk analysis", async () => {
  const { app } = createTestContext();

  await withServer(app, async (baseUrl) => {
    const validRes = await fetch(`${baseUrl}/api/v1/connections/risk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trainArrival: "2026-12-17T20:45:00+05:30",
        trainDeparture: "2026-12-17T21:00:00+05:30",
        minimumTransferMinutes: 10,
      }),
    });
    const validBody = await validRes.json();
    assert.equal(validRes.status, 200);
    assert.equal(validBody.data.risk, "FEASIBLE");
    assert.equal(validBody.data.remainingBuffer, 5);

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

test("Train and station endpoints validate params, forward requests, and never leak secrets", async () => {
  let capturedHeaders = null;
  let capturedUrl = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    return new Response(
      JSON.stringify({ data: { train_number: "69188", status: "ON_TIME" } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const { app, logLines } = createTestContext(mockFetch);

  await withServer(app, async (baseUrl) => {
    const trainRes = await fetch(`${baseUrl}/api/v1/trains/69188/live`);
    const trainBody = await trainRes.json();

    assert.equal(trainRes.status, 200);
    assert.equal(trainBody.data.train_number, "69188");
    assert.equal(capturedUrl, "https://ir.railcore.tech/v1/trains/69188/live");
    assert.equal(capturedHeaders["X-RailCore-Key"], TEST_SECRET);

    const stationRes = await fetch(`${baseUrl}/api/v1/stations/rtm/live`);
    assert.equal(stationRes.status, 200);
    assert.equal(capturedUrl, "https://ir.railcore.tech/v1/stations/RTM/live");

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

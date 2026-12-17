import test from "node:test";
import assert from "node:assert/strict";
import { createRailcoreService } from "../src/services/railcore.service.js";
import {
  NotFoundError,
  ServiceUnavailableError,
  UpstreamError,
  UpstreamRateLimitError,
} from "../src/utils/errors.js";

const BASE_CONFIG = Object.freeze({
  railcoreBaseUrl: "https://ir.railcore.tech/v1",
  railcoreKey: "secret-api-key-value",
  railcoreTimeoutMs: 2500,
});

test("railcoreService uses centralized config URL, key, and timeout signal", async () => {
  let capturedUrl = null;
  let capturedInit = null;

  const service = createRailcoreService({
    config: BASE_CONFIG,
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(
        JSON.stringify({
          data: {
            train_number: "69188",
            stations: [
              {
                station_code: "RTM",
                station_name: "Ratlam Jn",
                stop_type: "DESTINATION",
                sta: "10:45",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
  });

  const result = await service.getTrainSchedule("69188");
  assert.equal(capturedUrl, "https://ir.railcore.tech/v1/trains/69188/schedule");
  assert.equal(capturedInit.headers["X-RailCore-Key"], "secret-api-key-value");
  assert.ok(capturedInit.signal instanceof AbortSignal);
  assert.equal(result.train.trainNumber, "69188");
  assert.equal(result.stops[0].stationCode, "RTM");
});

test("railcoreService throws ServiceUnavailableError when key is missing", async () => {
  const service = createRailcoreService({
    config: { ...BASE_CONFIG, railcoreKey: "" },
    fetchImpl: async () => {
      throw new Error("should not call fetch");
    },
  });

  await assert.rejects(
    () => service.getTrainLive("69188"),
    (err) => err instanceof ServiceUnavailableError && err.statusCode === 503
  );
});

test("railcoreService maps timeouts and network errors without leaking secrets", async () => {
  const timeoutService = createRailcoreService({
    config: BASE_CONFIG,
    fetchImpl: async () => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    },
  });

  await assert.rejects(
    () => timeoutService.getTrainLive("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 504 &&
      err.code === "UPSTREAM_TIMEOUT"
  );

  const networkService = createRailcoreService({
    config: BASE_CONFIG,
    fetchImpl: async () => {
      throw new Error(`ECONNREFUSED key=${BASE_CONFIG.railcoreKey}`);
    },
  });

  await assert.rejects(
    () => networkService.getStationLive("RTM"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_UNREACHABLE" &&
      !err.message.includes(BASE_CONFIG.railcoreKey)
  );
});

test("railcoreService handles 404, 429, 401/403, and 5xx non-JSON responses", async () => {
  const makeService = (status, body, headers = {}) =>
    createRailcoreService({
      config: BASE_CONFIG,
      fetchImpl: async () => new Response(body, { status, headers }),
    });

  await assert.rejects(
    () => makeService(404, JSON.stringify({ error: "not found" })).getTrainLive("69188"),
    (err) => err instanceof NotFoundError && err.statusCode === 404
  );

  await assert.rejects(
    () =>
      makeService(429, "Too Many Requests", { "Retry-After": "45" }).getStationLive("RTM"),
    (err) =>
      err instanceof UpstreamRateLimitError &&
      err.statusCode === 429 &&
      err.code === "UPSTREAM_RATE_LIMITED" &&
      err.retryAfterSeconds === 45
  );

  await assert.rejects(
    () =>
      makeService(401, JSON.stringify({ error: "Invalid X-RailCore-Key" })).getTrainLive("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_AUTH_ERROR" &&
      !err.message.includes("Invalid")
  );

  await assert.rejects(
    () => makeService(502, "<html>Bad Gateway</html>").getTrainSchedule("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_SERVER_ERROR"
  );

  await assert.rejects(
    () => makeService(503, "Service Unavailable").getTrainSchedule("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 503 &&
      err.code === "UPSTREAM_SERVER_ERROR"
  );
});

test("railcoreService rejects invalid JSON, empty body, and malformed payload fields", async () => {
  const makeService = (body) =>
    createRailcoreService({
      config: BASE_CONFIG,
      fetchImpl: async () => new Response(body, { status: 200 }),
    });

  await assert.rejects(
    () => makeService("{not-json").getTrainLive("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_INVALID_RESPONSE"
  );

  await assert.rejects(
    () => makeService("   ").getTrainSchedule("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_INVALID_RESPONSE"
  );

  await assert.rejects(
    () => makeService(JSON.stringify({ data: { train_number: "69188" } })).getTrainLive("69188"),
    (err) =>
      err instanceof UpstreamError &&
      err.statusCode === 502 &&
      err.code === "UPSTREAM_MALFORMED_RESPONSE"
  );
});

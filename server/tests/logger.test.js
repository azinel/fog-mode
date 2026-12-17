import test from "node:test";
import assert from "node:assert/strict";
import { createLogger } from "../src/utils/logger.js";

function createMemoryStream() {
  const chunks = [];
  return {
    chunks,
    write(chunk) {
      chunks.push(chunk);
    },
    entries() {
      return chunks.map((line) => JSON.parse(line));
    },
  };
}

test("logger emits structured JSON and filters by level", () => {
  const stdout = createMemoryStream();
  const stderr = createMemoryStream();
  const logger = createLogger({
    level: "warn",
    stream: stdout,
    errorStream: stderr,
  });

  logger.info("ignored info");
  logger.warn("visible warn", { requestId: "req-1" });
  logger.error("visible error", { statusCode: 500 });

  assert.equal(stdout.chunks.length, 0);
  assert.equal(stderr.chunks.length, 2);

  const [warnEntry, errorEntry] = stderr.entries();
  assert.equal(warnEntry.level, "warn");
  assert.equal(warnEntry.message, "visible warn");
  assert.equal(warnEntry.requestId, "req-1");
  assert.ok(warnEntry.timestamp);

  assert.equal(errorEntry.level, "error");
  assert.equal(errorEntry.statusCode, 500);
});

test("logger redacts sensitive keys and scrubs secret values", () => {
  const stdout = createMemoryStream();
  const stderr = createMemoryStream();
  const secret = "super-secret-railcore-value";

  const logger = createLogger({
    level: "debug",
    secretValues: [secret],
    stream: stdout,
    errorStream: stderr,
  });

  logger.info("checking headers", {
    headers: {
      "X-RailCore-Key": secret,
      Authorization: "Bearer abc",
      Accept: "application/json",
    },
    password: "pw",
    nested: {
      token: "tok",
      safe: "ok",
    },
  });

  logger.error(`Upstream failed with key ${secret}`, {
    err: new Error(`Rejected key ${secret}`),
  });

  const [infoEntry] = stdout.entries();
  assert.equal(infoEntry.headers["X-RailCore-Key"], "[REDACTED]");
  assert.equal(infoEntry.headers.Authorization, "[REDACTED]");
  assert.equal(infoEntry.headers.Accept, "application/json");
  assert.equal(infoEntry.password, "[REDACTED]");
  assert.equal(infoEntry.nested.token, "[REDACTED]");
  assert.equal(infoEntry.nested.safe, "ok");

  const rawOutput = [...stdout.chunks, ...stderr.chunks].join("");
  assert.equal(rawOutput.includes(secret), false);
});

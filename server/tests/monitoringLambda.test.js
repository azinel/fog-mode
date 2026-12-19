import test from "node:test";
import assert from "node:assert/strict";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { createApp } from "../src/app.js";
import { ConfigError, loadConfig } from "../src/config/env.js";
import {
  createMonitoringLambdaHandler,
  createMonitoringRuntime,
  resolveInvocationTrigger,
} from "../src/lambda/monitoring.handler.js";
import { createJourneyRepository } from "../src/repositories/journey.repository.js";
import {
  createDynamoMonitoringLockRepository,
  MONITORING_LOCK_PK,
  MONITORING_LOCK_SK,
} from "../src/repositories/monitoringLock.repository.js";
import { createLogger } from "../src/utils/logger.js";

/**
 * In-memory DynamoDB DocumentClient mock supporting the commands and
 * conditional expressions used by Fog Mode repositories and distributed lock.
 */
function createMockDynamoDocClient({ onCommand } = {}) {
  const table = new Map();
  const commandLog = [];

  function keyOf(pk, sk) {
    return `${pk}::${sk}`;
  }

  function clone(value) {
    return value === undefined ? undefined : structuredClone(value);
  }

  function checkCondition(existing, expression, values = {}) {
    if (!expression) return true;
    if (expression === "attribute_not_exists(PK)") return !existing;
    if (expression === "attribute_not_exists(PK) AND attribute_not_exists(SK)") {
      return !existing;
    }
    if (expression === "attribute_exists(PK)") return Boolean(existing);
    if (expression === "attribute_exists(PK) AND attribute_not_exists(#version)") {
      return Boolean(existing) && existing.version === undefined;
    }
    if (expression === "attribute_exists(PK) AND #version = :expectedVersion") {
      return Boolean(existing) && existing.version === values[":expectedVersion"];
    }
    if (expression === "attribute_not_exists(PK) OR expiresAtEpochMs < :nowMs") {
      return !existing || existing.expiresAtEpochMs < values[":nowMs"];
    }
    if (expression === "ownerId = :ownerId") {
      return Boolean(existing) && existing.ownerId === values[":ownerId"];
    }
    throw new Error(`Unsupported ConditionExpression in mock: ${expression}`);
  }

  return {
    table,
    commandLog,
    async send(command) {
      commandLog.push(command);
      if (onCommand) {
        await onCommand(command, table);
      }

      if (command instanceof PutCommand) {
        const { Item, ConditionExpression, ExpressionAttributeValues } = command.input;
        const k = keyOf(Item.PK, Item.SK);
        if (!checkCondition(table.get(k), ConditionExpression, ExpressionAttributeValues)) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        table.set(k, clone(Item));
        return {};
      }

      if (command instanceof TransactWriteCommand) {
        const items = command.input.TransactItems || [];
        const reasons = [];
        let failed = false;

        for (const entry of items) {
          const put = entry.Put;
          const k = keyOf(put.Item.PK, put.Item.SK);
          const ok = checkCondition(
            table.get(k),
            put.ConditionExpression,
            put.ExpressionAttributeValues
          );
          if (!ok) {
            failed = true;
            reasons.push({ Code: "ConditionalCheckFailed" });
          } else {
            reasons.push({ Code: "None" });
          }
        }

        if (failed) {
          const err = new Error("Transaction cancelled");
          err.name = "TransactionCanceledException";
          err.CancellationReasons = reasons;
          throw err;
        }

        for (const entry of items) {
          const put = entry.Put;
          table.set(keyOf(put.Item.PK, put.Item.SK), clone(put.Item));
        }
        return {};
      }

      if (command instanceof GetCommand) {
        const { Key } = command.input;
        return { Item: clone(table.get(keyOf(Key.PK, Key.SK))) };
      }

      if (command instanceof DeleteCommand) {
        const { Key, ConditionExpression, ExpressionAttributeValues } = command.input;
        const k = keyOf(Key.PK, Key.SK);
        const existing = table.get(k);
        if (!checkCondition(existing, ConditionExpression, ExpressionAttributeValues)) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        table.delete(k);
        return { Attributes: clone(existing) };
      }

      if (command instanceof ScanCommand) {
        const { FilterExpression, ExpressionAttributeValues } = command.input;
        let items = Array.from(table.values()).map(clone);
        if (FilterExpression === "entityType = :entityType") {
          items = items.filter(
            (item) => item.entityType === ExpressionAttributeValues[":entityType"]
          );
        }
        return { Items: items };
      }

      if (command instanceof QueryCommand) {
        const {
          IndexName,
          KeyConditionExpression,
          ExpressionAttributeValues,
          ScanIndexForward = true,
        } = command.input;

        let matched = [];
        if (IndexName === "GSI1") {
          const pk = ExpressionAttributeValues[":pk"];
          matched = Array.from(table.values()).filter((item) => item.GSI1PK === pk);
          matched.sort((a, b) => String(a.GSI1SK).localeCompare(String(b.GSI1SK)));
        } else {
          const pk = ExpressionAttributeValues[":pk"];
          const prefix = ExpressionAttributeValues[":skPrefix"];
          matched = Array.from(table.values()).filter(
            (item) =>
              item.PK === pk &&
              typeof item.SK === "string" &&
              item.SK.startsWith(prefix)
          );
          matched.sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
        }

        if (ScanIndexForward === false) {
          matched.reverse();
        }
        return { Items: matched.map(clone) };
      }

      throw new Error(`Unexpected DynamoDB command: ${command?.constructor?.name}`);
    },
  };
}

function makeRailcorePayload({
  trainNumber,
  stationCode = "RTM",
  sta = "2026-12-20T18:00:00+05:30",
  std = "2026-12-20T18:30:00+05:30",
  actualArrival = "2026-12-20T18:05:00+05:30",
  actualDeparture = "2026-12-20T18:30:00+05:30",
  arrivalDelay = 5,
  departureDelay = 0,
}) {
  return {
    data: {
      train_number: trainNumber,
      freshness: { state: "FRESH", retrieved_at: new Date().toISOString() },
      stations: [
        {
          station_code: stationCode,
          station_name: "Ratlam Junction",
          stop_type: "INTERMEDIATE",
          sta,
          std,
          actual_arrival: actualArrival,
          actual_departure: actualDeparture,
          delay_arrival_minutes: arrivalDelay,
          delay_departure_minutes: departureDelay,
          timing_basis: "ACTUAL",
        },
      ],
    },
  };
}

function makeLambdaEnv(overrides = {}) {
  return {
    NODE_ENV: "production",
    LOG_LEVEL: "info",
    AWS_REGION: "ap-southeast-2",
    JOURNEY_STORAGE_DRIVER: "dynamodb",
    DYNAMODB_TABLE_NAME: "fog-mode-data",
    RAILCORE_KEY: "super-secret-railcore-key",
    MONITORING_ENABLED: "false",
    MONITORING_SCHEDULER_MODE: "external",
    MONITORING_CYCLE_TIMEOUT_MS: "10000",
    MONITORING_LOCK_TTL_MS: "60000",
    NOTIFICATION_PROVIDER: "local",
    ...overrides,
  };
}

function makeCapturingLogger() {
  const lines = [];
  const stream = {
    write(line) {
      lines.push(line);
    },
  };
  const logger = createLogger({
    level: "debug",
    secretValues: ["super-secret-railcore-key"],
    stream,
    errorStream: stream,
  });
  return { logger, lines };
}

test("resolveInvocationTrigger distinguishes EventBridge scheduled events from direct Lambda calls", () => {
  assert.equal(
    resolveInvocationTrigger({
      source: "aws.events",
      "detail-type": "Scheduled Event",
    }),
    "eventbridge"
  );
  assert.equal(
    resolveInvocationTrigger({ "detail-type": "Scheduled Event" }),
    "eventbridge"
  );
  assert.equal(resolveInvocationTrigger({ force: true }), "lambda");
  assert.equal(resolveInvocationTrigger({}), "lambda");
});

test("Lambda handler executes exactly one monitoring cycle against mocked DynamoDB and returns structured summary without leaking secrets", async () => {
  const docClient = createMockDynamoDocClient();
  const { logger, lines } = makeCapturingLogger();
  const secretKey = "super-secret-railcore-key";

  const env = makeLambdaEnv({ RAILCORE_KEY: secretKey });
  const config = loadConfig(env, { loadDotenv: false });

  // Seed one ACTIVE journey and one PAUSED journey
  const journeyRepo = createJourneyRepository({ config, docClient, logger });
  const activeJourney = await journeyRepo.create({
    id: "11111111-1111-4111-8111-111111111111",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 15,
    journeyDate: "2026-12-20",
    monitoringStatus: "ACTIVE",
    latestRisk: null,
    latestRiskAssessment: null,
    lastCheckedAt: null,
    lastCheckStatus: null,
    lastCheckError: null,
    lastTransitionAt: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  });
  await journeyRepo.create({
    id: "22222222-2222-4222-8222-222222222222",
    firstTrainNumber: "20962",
    connectingTrainNumber: "19038",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 15,
    journeyDate: "2026-12-20",
    monitoringStatus: "PAUSED",
    createdAt: "2026-12-20T00:01:00.000Z",
    updatedAt: "2026-12-20T00:01:00.000Z",
  });

  let inboundDelay = 5;
  let inboundArrival = "2026-12-20T18:05:00+05:30";
  let fetchCalls = 0;

  const fetchImpl = async (url) => {
    fetchCalls += 1;
    if (url.includes("/69188/")) {
      return new Response(
        JSON.stringify(
          makeRailcorePayload({
            trainNumber: "69188",
            actualArrival: inboundArrival,
            arrivalDelay: inboundDelay,
          })
        ),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify(makeRailcorePayload({ trainNumber: "12951" })),
      { status: 200 }
    );
  };

  const lambdaHandler = createMonitoringLambdaHandler({
    env,
    logger,
    docClient,
    fetchImpl,
  });

  const eventBridgeEvent = {
    version: "0",
    id: "eb-event-1",
    "detail-type": "Scheduled Event",
    source: "aws.events",
    time: "2026-12-20T12:00:00Z",
    detail: {},
  };

  // Invocation 1: baseline SAFE (no transition emitted, paused journey ignored)
  const res1 = await lambdaHandler(eventBridgeEvent, { awsRequestId: "req-1" });
  assert.equal(res1.status, "COMPLETED");
  assert.equal(res1.source, "eventbridge");
  assert.equal(res1.trigger, "eventbridge");
  assert.equal(res1.invocationId, "req-1");
  assert.equal(res1.eventId, "eb-event-1");
  assert.equal(res1.eventTime, "2026-12-20T12:00:00Z");
  assert.equal(res1.totalActive, 1);
  assert.equal(res1.checkedCount, 1);
  assert.equal(res1.failedCount, 0);
  assert.equal(res1.skippedCount, 0);
  assert.equal(res1.transitionCount, 0);
  assert.equal(fetchCalls, 2);

  // Lock must be released after completion
  assert.equal(docClient.table.has(`${MONITORING_LOCK_PK}::${MONITORING_LOCK_SK}`), false);

  // Invocation 2: inbound delayed -> SAFE -> AT_RISK transition persisted atomically
  inboundDelay = 22;
  inboundArrival = "2026-12-20T18:22:00+05:30";
  const res2 = await lambdaHandler(
    { ...eventBridgeEvent, id: "eb-event-2" },
    { awsRequestId: "req-2" }
  );
  assert.equal(res2.status, "COMPLETED");
  assert.equal(res2.checkedCount, 1);
  assert.equal(res2.transitionCount, 1);
  assert.equal(res2.transitions[0].previousRisk, "SAFE");
  assert.equal(res2.transitions[0].newRisk, "AT_RISK");
  assert.equal(res2.transitions[0].direction, "DETERIORATION");
  assert.equal(res2.invocationId, "req-2");
  assert.ok(docClient.commandLog.some((cmd) => cmd instanceof TransactWriteCommand));

  const updated = await journeyRepo.findById(activeJourney.id);
  assert.equal(updated.latestRisk, "AT_RISK");
  assert.equal(updated.lastCheckStatus, "SUCCEEDED");
  assert.ok(updated.lastTransitionAt);

  // Invocation 3: direct manual Lambda invoke while still AT_RISK -> no duplicate transition
  const res3 = await lambdaHandler({ force: true }, { awsRequestId: "req-3" });
  assert.equal(res3.source, "lambda");
  assert.equal(res3.trigger, "lambda");
  assert.equal(res3.transitionCount, 0);
  assert.equal(res3.invocationId, "req-3");

  // Ensure secrets never appear in logs or returned summary
  assert.equal(JSON.stringify(res2).includes(secretKey), false);
  assert.equal(lines.some((line) => line.includes(secretKey)), false);
});

test("DynamoDB distributed lock prevents overlapping Lambda executions and protects owner release", async () => {
  let currentNowMs = 1_700_000_000_000;
  const docClient = createMockDynamoDocClient();
  const lockRepo = createDynamoMonitoringLockRepository({
    docClient,
    tableName: "fog-mode-data",
    nowFn: () => currentNowMs,
  });

  // First owner acquires lock
  const first = await lockRepo.acquire({
    ownerId: "owner-1",
    trigger: "eventbridge",
    ttlMs: 60000,
  });
  assert.equal(first.acquired, true);
  const storedLock = docClient.table.get(`${MONITORING_LOCK_PK}::${MONITORING_LOCK_SK}`);
  assert.equal(storedLock.ttl, Math.ceil((currentNowMs + 60000) / 1000));

  // Second overlapping owner is rejected
  const second = await lockRepo.acquire({
    ownerId: "owner-2",
    trigger: "manual",
    ttlMs: 60000,
  });
  assert.equal(second.acquired, false);

  // Wrong owner cannot release lock held by owner-1
  const wrongRelease = await lockRepo.release({ ownerId: "owner-2" });
  assert.equal(wrongRelease.released, false);
  assert.equal(docClient.table.has(`${MONITORING_LOCK_PK}::${MONITORING_LOCK_SK}`), true);

  // After TTL expires, a new owner can take over
  currentNowMs += 61000;
  const takeover = await lockRepo.acquire({
    ownerId: "owner-2",
    trigger: "eventbridge",
    ttlMs: 60000,
  });
  assert.equal(takeover.acquired, true);

  // Expired original owner cannot delete takeover owner's lock
  const staleRelease = await lockRepo.release({ ownerId: "owner-1" });
  assert.equal(staleRelease.released, false);
  assert.equal(
    docClient.table.get(`${MONITORING_LOCK_PK}::${MONITORING_LOCK_SK}`).ownerId,
    "owner-2"
  );

  // Active owner releases cleanly
  const validRelease = await lockRepo.release({ ownerId: "owner-2" });
  assert.equal(validRelease.released, true);
  assert.equal(docClient.table.has(`${MONITORING_LOCK_PK}::${MONITORING_LOCK_SK}`), false);
});

test("Lambda skips cleanly and manual API returns 409 when another execution holds the DynamoDB lock", async () => {
  let releaseGate;
  const gate = new Promise((resolve) => {
    releaseGate = resolve;
  });

  const docClient = createMockDynamoDocClient();
  const env = makeLambdaEnv();
  const config = loadConfig(env, { loadDotenv: false });
  const journeyRepo = createJourneyRepository({ config, docClient });

  await journeyRepo.create({
    id: "33333333-3333-4333-8333-333333333333",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 15,
    journeyDate: "2026-12-20",
    monitoringStatus: "ACTIVE",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  });

  const fetchImpl = async (url) => {
    await gate;
    const trainNumber = url.includes("/69188/") ? "69188" : "12951";
    return new Response(JSON.stringify(makeRailcorePayload({ trainNumber })), {
      status: 200,
    });
  };

  // Two independent Lambda handler instances simulating concurrent containers
  const lambdaA = createMonitoringLambdaHandler({
    env,
    logger: createLogger({ level: "silent" }),
    docClient,
    fetchImpl,
  });
  const lambdaB = createMonitoringLambdaHandler({
    env,
    logger: createLogger({ level: "silent" }),
    docClient,
    fetchImpl,
  });

  // Express app simulating ECS API server sharing the same DynamoDB table
  const app = createApp({
    config,
    logger: createLogger({ level: "silent" }),
    services: { dynamoDocClient: docClient, fetchImpl },
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const inFlightA = lambdaA(
      { source: "aws.events", id: "eb-a" },
      { awsRequestId: "req-a" }
    );
    await new Promise((r) => setTimeout(r, 25));

    // Overlapping second Lambda container returns SKIPPED without throwing
    const skippedB = await lambdaB(
      { source: "aws.events", id: "eb-b" },
      { awsRequestId: "req-b" }
    );
    assert.equal(skippedB.status, "SKIPPED");
    assert.equal(skippedB.reason, "MONITORING_CYCLE_IN_PROGRESS");

    // Overlapping manual HTTP trigger returns 409 Conflict
    const conflictRes = await fetch(`${baseUrl}/api/v1/monitoring/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(conflictRes.status, 409);

    // Status API reports external scheduler mode
    const statusRes = await fetch(`${baseUrl}/api/v1/monitoring/status`);
    const statusBody = await statusRes.json();
    assert.equal(statusRes.status, 200);
    assert.equal(statusBody.data.schedulerMode, "external");

    // Finish first execution
    releaseGate();
    const completedA = await inFlightA;
    assert.equal(completedA.status, "COMPLETED");
    assert.equal(completedA.checkedCount, 1);

    // Once lock is released, manual API succeeds
    const manualRes = await fetch(`${baseUrl}/api/v1/monitoring/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(manualRes.status, 200);
    assert.equal((await manualRes.json()).data.checkedCount, 1);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test("Lambda runtime rejects non-dynamodb driver and recovers after failed initialization", async () => {
  assert.throws(
    () =>
      createMonitoringRuntime({
        env: {
          NODE_ENV: "production",
          JOURNEY_STORAGE_DRIVER: "file",
          RAILCORE_KEY: "dummy-key",
        },
      }),
    (err) => err instanceof ConfigError && /dynamodb/i.test(err.message)
  );

  // Failed cold-start initialization must not be permanently cached
  const dynamicEnv = {
    NODE_ENV: "production",
    AWS_REGION: "ap-southeast-2",
    JOURNEY_STORAGE_DRIVER: "dynamodb",
    DYNAMODB_TABLE_NAME: "fog-mode-data",
    RAILCORE_KEY: "",
  };
  const handler = createMonitoringLambdaHandler({
    env: dynamicEnv,
    docClient: createMockDynamoDocClient(),
    logger: createLogger({ level: "silent" }),
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });

  await assert.rejects(
    () => handler({ source: "aws.events" }, { awsRequestId: "fail-1" }),
    (err) => err instanceof ConfigError
  );

  dynamicEnv.RAILCORE_KEY = "recovered-key";
  const recovered = await handler(
    { source: "aws.events" },
    { awsRequestId: "ok-2" }
  );
  assert.equal(recovered.status, "COMPLETED");
  assert.equal(recovered.totalActive, 0);
  assert.equal(recovered.checkedCount, 0);
});

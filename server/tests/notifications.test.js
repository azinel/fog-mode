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
import {
  createDynamoNotificationRepository,
  createFileNotificationRepository,
} from "../src/repositories/notification.repository.js";
import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { createLocalNotificationAdapter } from "../src/notifications/localNotification.adapter.js";
import { createSnsClient } from "../src/notifications/snsClient.js";
import { createSnsNotificationAdapter } from "../src/notifications/snsNotification.adapter.js";
import {
  classifyNotificationType,
  createNotificationService,
  deriveNotificationId,
} from "../src/services/notification.service.js";

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fog-mode-notifications-"));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function makeJourney(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 15,
    journeyDate: "2026-12-18",
    monitoringStatus: "ACTIVE",
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    ...overrides,
  };
}

function makeEvent(overrides = {}) {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    journeyId: "11111111-1111-4111-8111-111111111111",
    cycleId: "33333333-3333-4333-8333-333333333333",
    previousRisk: "SAFE",
    newRisk: "AT_RISK",
    direction: "DETERIORATION",
    eventKey: "11111111-1111-4111-8111-111111111111:baseline:SAFE->AT_RISK",
    reasons: ["Remaining transfer buffer (3m) does not exceed required minimum (15m)"],
    detectedAt: "2026-12-17T12:00:00.000Z",
    ...overrides,
  };
}

test("classifyNotificationType maps transitions accurately and ignores unchanged risk", () => {
  assert.equal(classifyNotificationType({ previousRisk: "SAFE", newRisk: "SAFE" }), null);
  assert.equal(classifyNotificationType({ previousRisk: null, newRisk: "SAFE" }), null);

  assert.equal(
    classifyNotificationType({
      previousRisk: "SAFE",
      newRisk: "AT_RISK",
      direction: "DETERIORATION",
    }).type,
    "CONNECTION_AT_RISK"
  );

  assert.equal(
    classifyNotificationType({
      previousRisk: "AT_RISK",
      newRisk: "MISSED",
      direction: "DETERIORATION",
    }).type,
    "CONNECTION_MISSED"
  );

  assert.equal(
    classifyNotificationType({
      previousRisk: "AT_RISK",
      newRisk: "SAFE",
      direction: "IMPROVEMENT",
    }).type,
    "CONNECTION_RISK_IMPROVED"
  );

  assert.equal(
    classifyNotificationType({
      previousRisk: "MISSED",
      newRisk: "AT_RISK",
      direction: "IMPROVEMENT",
    }).type,
    "CONNECTION_RISK_IMPROVED"
  );

  assert.equal(
    classifyNotificationType({
      previousRisk: "SAFE",
      newRisk: "UNKNOWN",
      direction: "UNCERTAINTY",
    }).type,
    "MONITORING_DATA_UNAVAILABLE"
  );
});

test("notificationService generates, persists locally, deduplicates deterministically, and excludes PII/secrets", async () => {
  await withTempDir(async (dir) => {
    const journeysPath = path.join(dir, "journeys.json");
    const notificationsPath = path.join(dir, "notifications.json");
    const deliveredPath = path.join(dir, "delivered.json");

    const journeyRepo = createFileJourneyRepository({ filePath: journeysPath });
    const notificationRepo = createFileNotificationRepository({
      filePath: notificationsPath,
    });
    const localAdapter = createLocalNotificationAdapter({ filePath: deliveredPath });

    const journey = await journeyRepo.create(makeJourney());
    const service = createNotificationService({
      notificationRepository: notificationRepo,
      journeyRepository: journeyRepo,
      deliveryAdapter: localAdapter,
      maxRetries: 2,
      retryDelayMs: 0,
    });

    const event = makeEvent();
    const first = await service.notifyForTransitionEvent(event, journey);
    assert.equal(first.skipped, false);
    assert.equal(first.duplicate, false);
    assert.equal(first.notification.id, deriveNotificationId(event.id));
    assert.equal(first.notification.status, "SENT");
    assert.equal(first.notification.type, "CONNECTION_AT_RISK");
    assert.equal(first.notification.journeyId, journey.id);
    assert.equal(first.notification.firstTrainNumber, "69188");
    assert.equal(first.notification.connectingTrainNumber, "12951");
    assert.equal(first.notification.interchangeStationCode, "RTM");
    assert.equal(first.notification.riskLevel, "AT_RISK");
    assert.equal(first.notification.eventTimestamp, event.detectedAt);
    assert.equal(first.notification.attemptCount, 1);

    // Duplicate event is suppressed persistently (even across restarted service/repo instances)
    const restartedRepo = createFileNotificationRepository({
      filePath: notificationsPath,
    });
    const restartedService = createNotificationService({
      notificationRepository: restartedRepo,
      journeyRepository: journeyRepo,
      deliveryAdapter: localAdapter,
      maxRetries: 2,
      retryDelayMs: 0,
    });

    const duplicate = await restartedService.notifyForTransitionEvent(event, journey);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.notification.id, first.notification.id);

    // Unchanged risk never sends alert
    const unchanged = await restartedService.notifyForTransitionEvent(
      makeEvent({ previousRisk: "AT_RISK", newRisk: "AT_RISK" }),
      journey
    );
    assert.equal(unchanged.skipped, true);
    assert.equal(unchanged.reason, "UNCHANGED_RISK");

    // Verify local delivery JSON persisted exactly 1 record and contains no PII/secrets
    const deliveredRaw = await fs.readFile(deliveredPath, "utf8");
    const deliveredParsed = JSON.parse(deliveredRaw);
    assert.equal(deliveredParsed.items.length, 1);
    assert.equal("phoneNumber" in deliveredParsed.items[0], false);
    assert.equal("email" in deliveredParsed.items[0], false);
  });
});

test("notificationService executes bounded retries on failure and transitions FAILED after exhaustion", async () => {
  await withTempDir(async (dir) => {
    const secretValue = "secret-railcore-or-aws-token";
    const logLines = [];
    const logger = createLogger({
      level: "debug",
      secretValues: [secretValue],
      stream: { write: (l) => logLines.push(l) },
      errorStream: { write: (l) => logLines.push(l) },
    });

    const notificationRepo = createFileNotificationRepository({
      filePath: path.join(dir, "notifications.json"),
      logger,
    });
    const journeyRepo = createFileJourneyRepository({
      filePath: path.join(dir, "journeys.json"),
      logger,
    });
    const journey = await journeyRepo.create(makeJourney());

    // Case 1: Transient failure recovers within maxRetries
    let attempts = 0;
    const flakyAdapter = {
      name: "flaky",
      async send(n) {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error(`Transient error ${secretValue}`);
          err.code = "PROVIDER_TEMP_FAIL";
          throw err;
        }
        return {
          provider: "flaky",
          messageId: `ok-${n.id}`,
          deliveredAt: new Date().toISOString(),
        };
      },
    };

    const flakyService = createNotificationService({
      notificationRepository: notificationRepo,
      journeyRepository: journeyRepo,
      deliveryAdapter: flakyAdapter,
      logger,
      maxRetries: 2,
      retryDelayMs: 5,
    });

    const res1 = await flakyService.notifyForTransitionEvent(
      makeEvent({ id: "44444444-4444-4444-8444-444444444444", eventKey: "k1" }),
      journey
    );
    assert.equal(res1.notification.status, "SENT");
    assert.equal(res1.notification.attemptCount, 3);
    assert.equal(res1.notification.lastError, null);

    // Case 2: Always failing adapter exhausts bounded retries -> FAILED
    const failingAdapter = {
      name: "failing",
      async send() {
        const err = new Error(`Downstream rejected secret ${secretValue}`);
        err.code = "SNS_UNAVAILABLE";
        throw err;
      },
    };

    const failingService = createNotificationService({
      notificationRepository: notificationRepo,
      journeyRepository: journeyRepo,
      deliveryAdapter: failingAdapter,
      logger,
      maxRetries: 2,
      retryDelayMs: 5,
    });

    const res2 = await failingService.notifyForTransitionEvent(
      makeEvent({
        id: "55555555-5555-4555-8555-555555555555",
        eventKey: "k2",
        newRisk: "MISSED",
      }),
      journey
    );
    assert.equal(res2.notification.status, "FAILED");
    assert.equal(res2.notification.attemptCount, 3);
    assert.equal(res2.notification.lastError, "Delivery failed (SNS_UNAVAILABLE)");
    assert.equal(logLines.join("").includes(secretValue), false);
  });
});

test("AWS SNS adapter sends real PublishCommand with sanitized payload and DynamoDB repo deduplicates", async () => {
  const realClient = createSnsClient({ config: { awsRegion: "ap-southeast-2" } });
  assert.ok(realClient instanceof SNSClient);
  assert.equal(await realClient.config.region(), "ap-southeast-2");

  const topicArn = "arn:aws:sns:ap-southeast-2:123456789012:fog-mode-alerts";
  const sentSnsCommands = [];
  const snsAdapter = createSnsNotificationAdapter({
    topicArn,
    snsClient: {
      async send(command) {
        sentSnsCommands.push(command);
        return { MessageId: "sns-msg-123" };
      },
    },
  });

  const receipt = await snsAdapter.send({
    id: "66666666-6666-4666-8666-666666666666",
    eventId: "77777777-7777-4777-8777-777777777777",
    type: "CONNECTION_MISSED",
    title: "Connection missed\r\n" + "X".repeat(120),
    message: "Connection missed",
    journeyId: "11111111-1111-4111-8111-111111111111",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    riskLevel: "MISSED",
    reasons: ["Inbound train delayed"],
    eventTimestamp: "2026-12-17T12:00:00.000Z",
    phoneNumber: "+61400000000",
    email: "user@example.com",
  });

  assert.equal(receipt.provider, "sns");
  assert.equal(receipt.messageId, "sns-msg-123");
  assert.ok(receipt.deliveredAt);
  assert.equal(sentSnsCommands.length, 1);
  assert.ok(sentSnsCommands[0] instanceof PublishCommand);
  assert.equal(sentSnsCommands[0].input.TopicArn, topicArn);
  assert.ok(sentSnsCommands[0].input.Subject.length <= 100);
  assert.equal(/[\r\n]/.test(sentSnsCommands[0].input.Subject), false);
  assert.match(sentSnsCommands[0].input.Subject, /Fog Mode \| Connection Missed: 69188 -> 12951 at RTM/);
  const emailBody = sentSnsCommands[0].input.Message;
  assert.equal(emailBody.trim().startsWith("{"), false);
  assert.match(emailBody, /FOG MODE/);
  assert.match(emailBody, /Connection appears missed based on available timings\./);
  assert.match(emailBody, /69188/);
  assert.match(emailBody, /12951/);
  assert.match(emailBody, /RTM/);
  assert.equal(emailBody.includes("66666666-6666-4666-8666-666666666666"), false);
  assert.equal(emailBody.includes("77777777-7777-4777-8777-777777777777"), false);
  assert.equal(emailBody.includes("11111111-1111-4111-8111-111111111111"), false);
  assert.equal(emailBody.includes("user@example.com"), false);
  assert.equal(emailBody.includes("+61400000000"), false);
  assert.deepEqual(sentSnsCommands[0].input.MessageAttributes, {
    journeyId: { DataType: "String", StringValue: "11111111-1111-4111-8111-111111111111" },
    notificationType: { DataType: "String", StringValue: "CONNECTION_MISSED" },
    riskLevel: { DataType: "String", StringValue: "MISSED" },
  });

  // AWS SDK v3 error names are normalized to err.code for safe failure reporting
  const failingSnsAdapter = createSnsNotificationAdapter({
    topicArn,
    snsClient: {
      async send() {
        const err = new Error("Rate exceeded");
        err.name = "ThrottlingException";
        throw err;
      },
    },
  });
  await assert.rejects(
    () =>
      failingSnsAdapter.send({
        id: "88888888-8888-4888-8888-888888888888",
        eventId: "99999999-9999-4999-8999-999999999999",
        type: "CONNECTION_AT_RISK",
        title: "Connection at risk",
        message: "At risk",
        journeyId: "11111111-1111-4111-8111-111111111111",
        firstTrainNumber: "69188",
        connectingTrainNumber: "12951",
        interchangeStationCode: "RTM",
        riskLevel: "AT_RISK",
        reasons: [],
        eventTimestamp: "2026-12-17T12:00:00.000Z",
      }),
    (err) => err.code === "ThrottlingException"
  );

  // Unconfigured SNS fails safely
  const unconfiguredSns = createSnsNotificationAdapter({});
  await assert.rejects(() => unconfiguredSns.send({}), (err) => err.code === "SNS_NOT_CONFIGURED");

  // DynamoDB notification repository deduplication
  const store = new Map();
  const dynamoRepo = createDynamoNotificationRepository({
    tableName: "fog-mode-table",
    docClient: {
      async send(cmd) {
        if (cmd instanceof TransactWriteCommand) {
          for (const entry of cmd.input.TransactItems) {
            const item = entry.Put.Item;
            if (store.has(item.PK)) {
              const err = new Error("Transaction cancelled");
              err.name = "TransactionCanceledException";
              err.CancellationReasons = [{ Code: "ConditionalCheckFailed" }];
              throw err;
            }
          }
          for (const entry of cmd.input.TransactItems) {
            store.set(entry.Put.Item.PK, entry.Put.Item);
          }
          return {};
        }
        if (cmd instanceof GetCommand) {
          return { Item: store.get(cmd.input.Key.PK) };
        }
        return {};
      },
    },
  });

  const sample = {
    id: "66666666-6666-4666-8666-666666666666",
    eventId: "77777777-7777-4777-8777-777777777777",
    dedupeKey: "k-dynamo",
    type: "CONNECTION_MISSED",
    title: "Connection missed",
    message: "Connection missed",
    journeyId: "11111111-1111-4111-8111-111111111111",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-18",
    previousRisk: "AT_RISK",
    riskLevel: "MISSED",
    reasons: [],
    eventTimestamp: "2026-12-17T12:00:00.000Z",
    status: "PENDING",
    attemptCount: 0,
    maxRetries: 2,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
  };

  const c1 = await dynamoRepo.createIfNotExists(sample);
  const c2 = await dynamoRepo.createIfNotExists(sample);
  assert.equal(c1.created, true);
  assert.equal(c2.created, false);
  assert.equal(c2.duplicate, true);
});

test("Notification HTTP APIs list, inspect, retry failed notifications, and prevent duplicate retries", async () => {
  await withTempDir(async (dir) => {
    let shouldFailDelivery = true;
    let firstTrainDelayed = false;

    const customAdapter = {
      name: "test-adapter",
      async send(notification) {
        if (shouldFailDelivery) {
          const err = new Error("Simulated delivery outage");
          err.code = "DELIVERY_OUTAGE";
          throw err;
        }
        return {
          provider: "test-adapter",
          messageId: `msg-${notification.id}`,
          deliveredAt: new Date().toISOString(),
        };
      },
    };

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
                actual_arrival:
                  isInbound && firstTrainDelayed
                    ? "2026-12-18T18:25:00+05:30"
                    : "2026-12-18T18:05:00+05:30",
                actual_departure: "2026-12-18T18:30:00+05:30",
                delay_arrival_minutes: isInbound && firstTrainDelayed ? 25 : 5,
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
        RAILCORE_KEY: "test-notifications-api-key",
        JOURNEY_STORAGE_PATH: path.join(dir, "journeys.json"),
        MONITORING_EVENTS_PATH: path.join(dir, "events.json"),
        NOTIFICATIONS_STORAGE_PATH: path.join(dir, "notifications.json"),
        NOTIFICATION_MAX_RETRIES: "1",
        NOTIFICATION_RETRY_DELAY_MS: "0",
      },
      { loadDotenv: false }
    );

    const app = createApp({
      config,
      logger: createLogger({ level: "silent" }),
      services: {
        fetchImpl,
        notificationAdapter: customAdapter,
      },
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

      // Baseline SAFE check -> no notification generated
      await fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      let listRes = await fetch(`${baseUrl}/api/v1/notifications`);
      assert.equal((await listRes.json()).data.length, 0);

      // Delay train -> SAFE -> AT_RISK transition -> notification created & fails delivery
      firstTrainDelayed = true;
      await fetch(`${baseUrl}/api/v1/monitoring/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      listRes = await fetch(
        `${baseUrl}/api/v1/notifications?journeyId=${journeyId}&status=failed`
      );
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listBody.data.length, 1);

      const failedNotification = listBody.data[0];
      assert.equal(failedNotification.status, "FAILED");
      assert.equal(failedNotification.type, "CONNECTION_AT_RISK");
      assert.equal(failedNotification.attemptCount, 2);

      // Get by ID
      const getRes = await fetch(
        `${baseUrl}/api/v1/notifications/${failedNotification.id}`
      );
      assert.equal(getRes.status, 200);
      assert.equal((await getRes.json()).data.id, failedNotification.id);

      // Validation errors & 404
      assert.equal(
        (await fetch(`${baseUrl}/api/v1/notifications/invalid-id`)).status,
        400
      );
      assert.equal(
        (
          await fetch(
            `${baseUrl}/api/v1/notifications/99999999-9999-4999-8999-999999999999`
          )
        ).status,
        404
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/v1/notifications?status=BOGUS`)).status,
        400
      );

      // Restore delivery adapter and retry
      shouldFailDelivery = false;
      const retryRes = await fetch(
        `${baseUrl}/api/v1/notifications/${failedNotification.id}/retry`,
        { method: "POST" }
      );
      const retryBody = await retryRes.json();
      assert.equal(retryRes.status, 200);
      assert.equal(retryBody.data.status, "SENT");
      assert.equal(retryBody.data.attemptCount, 3);

      // Retrying an already SENT notification returns 409 Conflict
      const duplicateRetryRes = await fetch(
        `${baseUrl}/api/v1/notifications/${failedNotification.id}/retry`,
        { method: "POST" }
      );
      assert.equal(duplicateRetryRes.status, 409);
    } finally {
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

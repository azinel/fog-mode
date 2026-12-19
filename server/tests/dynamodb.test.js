import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createDynamoDocClient } from "../src/repositories/dynamoClient.js";
import { createJourneyRepository } from "../src/repositories/journey.repository.js";
import { createMonitoringEventRepository } from "../src/repositories/monitoringEvent.repository.js";
import { createNotificationRepository } from "../src/repositories/notification.repository.js";
import { createJourneyService } from "../src/services/journey.service.js";
import { createNotificationService } from "../src/services/notification.service.js";
import { ConflictError, NotFoundError } from "../src/utils/errors.js";
import { createLogger } from "../src/utils/logger.js";

/**
 * Minimal in-memory DynamoDB table simulator supporting AWS SDK v3 DocumentClient commands,
 * condition expressions, transactions, GSI1 queries, and cursor-based pagination.
 */
function createFakeDynamoDocClient({ pageSize = 100, onBeforeCommand } = {}) {
  const table = new Map(); // key: `${PK}::${SK}` -> item
  const commandLog = [];

  function compositeKey(pk, sk) {
    return `${pk}::${sk}`;
  }

  function clone(value) {
    return value === undefined ? undefined : structuredClone(value);
  }

  function evaluateCondition(existingItem, conditionExpression, expressionAttributeValues = {}) {
    if (!conditionExpression) {
      return true;
    }

    if (conditionExpression === "attribute_not_exists(PK)") {
      return !existingItem;
    }

    if (conditionExpression === "attribute_not_exists(PK) AND attribute_not_exists(SK)") {
      return !existingItem;
    }

    if (conditionExpression === "attribute_exists(PK)") {
      return Boolean(existingItem);
    }

    if (conditionExpression === "attribute_exists(PK) AND attribute_not_exists(#version)") {
      return Boolean(existingItem) && existingItem.version === undefined;
    }

    if (conditionExpression === "attribute_exists(PK) AND #version = :expectedVersion") {
      return (
        Boolean(existingItem) &&
        existingItem.version === expressionAttributeValues[":expectedVersion"]
      );
    }

    throw new Error(`Unsupported ConditionExpression in test harness: ${conditionExpression}`);
  }

  function paginate(allItems, exclusiveStartKey) {
    const startIndex =
      exclusiveStartKey && typeof exclusiveStartKey.offset === "number"
        ? exclusiveStartKey.offset
        : 0;
    const slice = allItems.slice(startIndex, startIndex + pageSize);
    const nextOffset = startIndex + slice.length;
    const LastEvaluatedKey =
      nextOffset < allItems.length ? { offset: nextOffset } : undefined;
    return { Items: slice.map(clone), LastEvaluatedKey };
  }

  return {
    commandLog,
    table,
    async send(command) {
      commandLog.push(command);
      if (typeof onBeforeCommand === "function") {
        await onBeforeCommand(command, table);
      }

      if (command instanceof PutCommand) {
        const { Item, ConditionExpression, ExpressionAttributeValues } = command.input;
        const key = compositeKey(Item.PK, Item.SK);
        const existing = table.get(key);
        if (!evaluateCondition(existing, ConditionExpression, ExpressionAttributeValues)) {
          const err = new Error("The conditional request failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        table.set(key, clone(Item));
        return {};
      }

      if (command instanceof TransactWriteCommand) {
        const transactItems = command.input.TransactItems || [];
        const reasons = [];
        let hasFailure = false;

        for (const entry of transactItems) {
          const put = entry.Put;
          const key = compositeKey(put.Item.PK, put.Item.SK);
          const existing = table.get(key);
          const ok = evaluateCondition(
            existing,
            put.ConditionExpression,
            put.ExpressionAttributeValues
          );
          if (!ok) {
            hasFailure = true;
            reasons.push({ Code: "ConditionalCheckFailed" });
          } else {
            reasons.push({ Code: "None" });
          }
        }

        if (hasFailure) {
          const err = new Error("Transaction cancelled");
          err.name = "TransactionCanceledException";
          err.CancellationReasons = reasons;
          throw err;
        }

        for (const entry of transactItems) {
          const put = entry.Put;
          table.set(compositeKey(put.Item.PK, put.Item.SK), clone(put.Item));
        }
        return {};
      }

      if (command instanceof GetCommand) {
        const { Key } = command.input;
        const found = table.get(compositeKey(Key.PK, Key.SK));
        return { Item: clone(found) };
      }

      if (command instanceof DeleteCommand) {
        const { Key, ConditionExpression } = command.input;
        const k = compositeKey(Key.PK, Key.SK);
        const existing = table.get(k);
        if (!evaluateCondition(existing, ConditionExpression)) {
          const err = new Error("The conditional request failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        table.delete(k);
        return { Attributes: clone(existing) };
      }

      if (command instanceof ScanCommand) {
        const { FilterExpression, ExpressionAttributeValues, ExclusiveStartKey } = command.input;
        // Simulate DynamoDB scanning a page BEFORE applying FilterExpression
        const allItems = Array.from(table.values());
        const page = paginate(allItems, ExclusiveStartKey);
        if (FilterExpression === "entityType = :entityType") {
          const target = ExpressionAttributeValues[":entityType"];
          page.Items = page.Items.filter((item) => item.entityType === target);
        }
        return page;
      }

      if (command instanceof QueryCommand) {
        const {
          IndexName,
          KeyConditionExpression,
          ExpressionAttributeValues,
          ScanIndexForward = true,
          ExclusiveStartKey,
        } = command.input;

        let matched = [];
        if (IndexName === "GSI1") {
          const pk = ExpressionAttributeValues[":pk"];
          if (KeyConditionExpression === "GSI1PK = :pk AND GSI1SK = :sk") {
            const sk = ExpressionAttributeValues[":sk"];
            matched = Array.from(table.values()).filter(
              (item) => item.GSI1PK === pk && item.GSI1SK === sk
            );
          } else if (KeyConditionExpression === "GSI1PK = :pk AND begins_with(GSI1SK, :sk)") {
            const skPrefix = ExpressionAttributeValues[":sk"];
            matched = Array.from(table.values()).filter(
              (item) =>
                item.GSI1PK === pk &&
                typeof item.GSI1SK === "string" &&
                item.GSI1SK.startsWith(skPrefix)
            );
          } else if (KeyConditionExpression === "GSI1PK = :pk") {
            matched = Array.from(table.values()).filter((item) => item.GSI1PK === pk);
          }
          matched.sort((a, b) => String(a.GSI1SK).localeCompare(String(b.GSI1SK)));
        } else {
          const pk = ExpressionAttributeValues[":pk"];
          const skPrefix = ExpressionAttributeValues[":skPrefix"];
          matched = Array.from(table.values()).filter(
            (item) =>
              item.PK === pk &&
              typeof item.SK === "string" &&
              item.SK.startsWith(skPrefix)
          );
          matched.sort((a, b) => String(a.SK).localeCompare(String(b.SK)));
        }

        if (ScanIndexForward === false) {
          matched.reverse();
        }

        return paginate(matched, ExclusiveStartKey);
      }

      throw new Error(`Unexpected command type: ${command?.constructor?.name}`);
    },
  };
}

test("createDynamoDocClient and createApp wire AWS SDK v3 DynamoDBDocumentClient in production mode", async () => {
  const receivedTargets = [];
  // The AWS SDK credential provider reads process.env directly. loadConfig's
  // injected envSource is intentionally isolated and does not populate it.
  const previousAwsCredentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  };
  process.env.AWS_ACCESS_KEY_ID = "testAccessKey";
  process.env.AWS_SECRET_ACCESS_KEY = "testSecretKey";
  const server = http.createServer((req, res) => {
    receivedTargets.push(req.headers["x-amz-target"]);
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/x-amz-json-1.0" });
      res.end(JSON.stringify({ Items: [], Count: 0, ScannedCount: 0 }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;

  try {
    const config = loadConfig(
      {
        NODE_ENV: "production",
        RAILCORE_KEY: "test-prod-key",
        JOURNEY_STORAGE_DRIVER: "dynamodb",
        DYNAMODB_TABLE_NAME: "fog-mode-prod",
        AWS_REGION: "ap-south-1",
        DYNAMODB_ENDPOINT: endpoint,
      },
      { loadDotenv: false }
    );

    const docClient = createDynamoDocClient({ config });
    assert.ok(docClient instanceof DynamoDBDocumentClient);
    assert.equal(await docClient.config.region(), "ap-south-1");

    // createApp with no injected dynamoDocClient initializes and injects it into all 3 repositories
    const app = createApp({
      config,
      logger: createLogger({ level: "silent" }),
    });
    const appServer = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${appServer.address().port}`;

    try {
      const journeysRes = await fetch(`${baseUrl}/api/v1/journeys`);
      assert.equal(journeysRes.status, 200);

      const eventsRes = await fetch(`${baseUrl}/api/v1/monitoring/events`);
      assert.equal(eventsRes.status, 200);

      const notificationsRes = await fetch(`${baseUrl}/api/v1/notifications`);
      assert.equal(notificationsRes.status, 200);

      assert.deepEqual(receivedTargets, [
        "DynamoDB_20120810.Scan",
        "DynamoDB_20120810.Query",
        "DynamoDB_20120810.Scan",
      ]);
    } finally {
      await new Promise((resolve, reject) =>
        appServer.close((err) => (err ? reject(err) : resolve()))
      );
    }
  } finally {
    if (previousAwsCredentials.accessKeyId === undefined) {
      delete process.env.AWS_ACCESS_KEY_ID;
    } else {
      process.env.AWS_ACCESS_KEY_ID = previousAwsCredentials.accessKeyId;
    }
    if (previousAwsCredentials.secretAccessKey === undefined) {
      delete process.env.AWS_SECRET_ACCESS_KEY;
    } else {
      process.env.AWS_SECRET_ACCESS_KEY = previousAwsCredentials.secretAccessKey;
    }

    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test("DynamoDB repositories paginate QueryCommand and ScanCommand across multiple pages including empty filtered pages", async () => {
  // pageSize=1 forces every item onto its own DynamoDB page, including lock/other entityType items
  const docClient = createFakeDynamoDocClient({ pageSize: 1 });
  const config = {
    journeyStorageDriver: "dynamodb",
    dynamoTableName: "fog-mode-test",
  };

  const journeyRepo = createJourneyRepository({ config, docClient });
  const eventRepo = createMonitoringEventRepository({ config, docClient });
  const notificationRepo = createNotificationRepository({ config, docClient });

  // Seed 3 journeys
  for (let i = 1; i <= 3; i += 1) {
    await journeyRepo.create({
      id: `00000000-0000-4000-8000-00000000000${i}`,
      firstTrainNumber: `6918${i}`,
      connectingTrainNumber: `1295${i}`,
      interchangeStationCode: "RTM",
      minimumTransferMinutes: 10,
      journeyDate: "2026-12-18",
      monitoringStatus: i === 1 ? "ARCHIVED" : "ACTIVE",
      createdAt: `2026-12-17T10:00:0${i}.000Z`,
      updatedAt: `2026-12-17T10:00:0${i}.000Z`,
    });
  }

  // Seed 3 monitoring events (plus 3 EVENT_KEY lock items in the same table!)
  for (let i = 1; i <= 3; i += 1) {
    await eventRepo.recordTransition({
      id: `10000000-0000-4000-8000-00000000000${i}`,
      journeyId: "00000000-0000-4000-8000-000000000002",
      cycleId: `cycle-${i}`,
      previousRisk: "SAFE",
      newRisk: "AT_RISK",
      direction: "DETERIORATION",
      eventKey: `j2:step-${i}:SAFE->AT_RISK`,
      reasons: [`Reason ${i}`],
      assessment: { risk: "AT_RISK" },
      detectedAt: `2026-12-17T11:00:0${i}.000Z`,
    });
  }

  // Seed 3 notifications (plus 3 NOTIFICATION_DEDUPE lock items in the same table!)
  for (let i = 1; i <= 3; i += 1) {
    await notificationRepo.createIfNotExists({
      id: `20000000-0000-4000-8000-00000000000${i}`,
      eventId: `10000000-0000-4000-8000-00000000000${i}`,
      dedupeKey: `notif-key-${i}`,
      type: "CONNECTION_AT_RISK",
      title: "Connection at risk",
      message: `Alert ${i}`,
      journeyId: "00000000-0000-4000-8000-000000000002",
      firstTrainNumber: "69182",
      connectingTrainNumber: "12952",
      interchangeStationCode: "RTM",
      journeyDate: "2026-12-18",
      previousRisk: "SAFE",
      riskLevel: "AT_RISK",
      reasons: [],
      eventTimestamp: `2026-12-17T11:00:0${i}.000Z`,
      status: i === 2 ? "FAILED" : "SENT",
      attemptCount: 1,
      maxRetries: 2,
      createdAt: `2026-12-17T12:00:0${i}.000Z`,
      updatedAt: `2026-12-17T12:00:0${i}.000Z`,
    });
  }

  // Verify ScanCommand pagination retrieves all 3 journeys even across non-journey items
  const allJourneys = await journeyRepo.findAll();
  assert.equal(allJourneys.length, 3);

  // Verify QueryCommand pagination on GSI1 finds non-archived duplicate even when archived item is on page 1
  await journeyRepo.create({
    id: "00000000-0000-4000-8000-000000000009",
    firstTrainNumber: "69181",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 10,
    journeyDate: "2026-12-18",
    monitoringStatus: "ACTIVE",
    createdAt: "2026-12-17T10:00:09.000Z",
    updatedAt: "2026-12-17T10:00:09.000Z",
  });
  const dup = await journeyRepo.findDuplicate({
    firstTrainNumber: "69181",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-18",
  });
  assert.equal(dup?.id, "00000000-0000-4000-8000-000000000009");

  // Verify QueryCommand pagination for monitoring events (both global GSI1 and journey PK)
  const allEvents = await eventRepo.findAll();
  assert.equal(allEvents.length, 3);
  assert.equal(allEvents[0].id, "10000000-0000-4000-8000-000000000003");

  const limitedEvents = await eventRepo.findAll({
    journeyId: "00000000-0000-4000-8000-000000000002",
    limit: 2,
  });
  assert.equal(limitedEvents.length, 2);

  // Verify QueryCommand and ScanCommand pagination for notifications
  const failedNotifications = await notificationRepo.findAll({
    journeyId: "00000000-0000-4000-8000-000000000002",
    status: "FAILED",
  });
  assert.equal(failedNotifications.length, 1);
  assert.equal(failedNotifications[0].id, "20000000-0000-4000-8000-000000000002");

  const allNotifications = await notificationRepo.findAll();
  assert.equal(allNotifications.length, 3);
  assert.equal(allNotifications[0].id, "20000000-0000-4000-8000-000000000003");
});

test("Monitoring event repository atomically deduplicates transitions by eventKey via TransactWriteCommand", async () => {
  const docClient = createFakeDynamoDocClient();
  const repo = createMonitoringEventRepository({
    config: { journeyStorageDriver: "dynamodb", dynamoTableName: "fog-mode-test" },
    docClient,
  });

  const first = await repo.recordTransition({
    id: "event-uuid-1",
    journeyId: "journey-1",
    cycleId: "cycle-1",
    previousRisk: "SAFE",
    newRisk: "AT_RISK",
    direction: "DETERIORATION",
    eventKey: "journey-1:baseline:SAFE->AT_RISK",
    reasons: ["Train delayed"],
    assessment: { risk: "AT_RISK" },
    detectedAt: "2026-12-17T12:00:00.000Z",
  });
  assert.equal(first.recorded, true);
  assert.equal(first.duplicate, false);

  // Different id and detectedAt, same eventKey -> must be rejected as duplicate
  const second = await repo.recordTransition({
    id: "event-uuid-2",
    journeyId: "journey-1",
    cycleId: "cycle-2",
    previousRisk: "SAFE",
    newRisk: "AT_RISK",
    direction: "DETERIORATION",
    eventKey: "journey-1:baseline:SAFE->AT_RISK",
    reasons: ["Train delayed"],
    assessment: { risk: "AT_RISK" },
    detectedAt: "2026-12-17T12:01:00.000Z",
  });
  assert.equal(second.recorded, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.event, null);

  // Verify only 1 event is returned and lock items are excluded
  const events = await repo.findAll({ journeyId: "journey-1" });
  assert.equal(events.length, 1);
  assert.equal(events[0].id, "event-uuid-1");
  assert.ok(docClient.commandLog.some((cmd) => cmd instanceof TransactWriteCommand));
});

test("Notification repository enforces dedupeKey uniqueness across distinct notification IDs", async () => {
  const docClient = createFakeDynamoDocClient();
  const repo = createNotificationRepository({
    config: { journeyStorageDriver: "dynamodb", dynamoTableName: "fog-mode-test" },
    docClient,
  });

  const baseNotification = {
    id: "notif-1",
    eventId: "event-1",
    dedupeKey: "journey-1:baseline:SAFE->MISSED",
    type: "CONNECTION_MISSED",
    title: "Connection missed",
    message: "Connection missed",
    journeyId: "journey-1",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-18",
    previousRisk: "SAFE",
    riskLevel: "MISSED",
    reasons: [],
    eventTimestamp: "2026-12-17T12:00:00.000Z",
    status: "PENDING",
    attemptCount: 0,
    maxRetries: 2,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
  };

  const first = await repo.createIfNotExists(baseNotification);
  assert.equal(first.created, true);
  assert.equal(first.duplicate, false);

  // Different id and eventId, same dedupeKey -> suppressed and returns original notification
  const second = await repo.createIfNotExists({
    ...baseNotification,
    id: "notif-2",
    eventId: "event-2",
  });
  assert.equal(second.created, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.notification?.id, "notif-1");

  const all = await repo.findAll();
  assert.equal(all.length, 1);
  assert.equal(all[0].id, "notif-1");
});

test("Optimistic locking prevents concurrent update overwrites on journeys and notifications", async () => {
  // 1. Journey repository & service concurrency
  let injectConcurrentJourneyEdit = false;
  const journeyDocClient = createFakeDynamoDocClient({
    async onBeforeCommand(command, table) {
      if (
        injectConcurrentJourneyEdit &&
        command instanceof PutCommand &&
        command.input.Item?.PK === "JOURNEY#j-race" &&
        command.input.ConditionExpression?.includes("#version")
      ) {
        injectConcurrentJourneyEdit = false;
        const key = "JOURNEY#j-race::METADATA";
        const current = structuredClone(table.get(key));
        current.minimumTransferMinutes = 99;
        current.version = (current.version ?? 1) + 1;
        table.set(key, current);
      }
    },
  });

  const journeyRepo = createJourneyRepository({
    config: { journeyStorageDriver: "dynamodb", dynamoTableName: "fog-mode-test" },
    docClient: journeyDocClient,
  });

  const createdJourney = await journeyRepo.create({
    id: "j-race",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 10,
    journeyDate: "2026-12-18",
    monitoringStatus: "ACTIVE",
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
  });
  assert.equal(createdJourney.version, 1);

  // Simulate concurrent write between repo.update's GetCommand and PutCommand
  injectConcurrentJourneyEdit = true;
  await assert.rejects(
    () => journeyRepo.update("j-race", { minimumTransferMinutes: 25 }),
    (err) => err instanceof ConflictError
  );
  const afterRace = await journeyRepo.findById("j-race");
  assert.equal(afterRace.minimumTransferMinutes, 99);
  assert.equal(afterRace.version, 2);

  // Service-level stale version check (e.g. caller read v2, another writer bumped to v3)
  const journeyService = createJourneyService({ journeyRepository: journeyRepo });
  await journeyRepo.update("j-race", { monitoringStatus: "PAUSED" }, { expectedVersion: 2 });
  await assert.rejects(
    () =>
      journeyRepo.update(
        "j-race",
        { minimumTransferMinutes: 15 },
        { expectedVersion: 2 }
      ),
    (err) => err instanceof ConflictError
  );

  // Delete then update throws NotFoundError
  await journeyRepo.delete("j-race");
  await assert.rejects(
    () => journeyService.updateJourney("j-race", { minimumTransferMinutes: 20 }),
    (err) => err instanceof NotFoundError
  );

  // 2. Notification retry concurrency: two concurrent retries on a FAILED notification
  const notifDocClient = createFakeDynamoDocClient();
  const notifRepo = createNotificationRepository({
    config: { journeyStorageDriver: "dynamodb", dynamoTableName: "fog-mode-test" },
    docClient: notifDocClient,
  });

  await notifRepo.createIfNotExists({
    id: "n-race",
    eventId: "e-race",
    dedupeKey: "k-race",
    type: "CONNECTION_AT_RISK",
    title: "Connection at risk",
    message: "Alert",
    journeyId: "j-1",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-18",
    previousRisk: "SAFE",
    riskLevel: "AT_RISK",
    reasons: [],
    eventTimestamp: "2026-12-17T12:00:00.000Z",
    status: "FAILED",
    attemptCount: 1,
    maxRetries: 2,
    createdAt: "2026-12-17T12:00:00.000Z",
    updatedAt: "2026-12-17T12:00:00.000Z",
  });

  let deliveryCount = 0;
  const notificationService = createNotificationService({
    notificationRepository: notifRepo,
    monitoringEventRepository: createMonitoringEventRepository({
      config: { journeyStorageDriver: "dynamodb", dynamoTableName: "fog-mode-test" },
      docClient: notifDocClient,
    }),
    journeyRepository: journeyRepo,
    deliveryAdapter: {
      name: "slow-mock",
      async send(n) {
        deliveryCount += 1;
        await new Promise((r) => setTimeout(r, 20));
        return {
          provider: "slow-mock",
          messageId: `m-${n.id}`,
          deliveredAt: new Date().toISOString(),
        };
      },
    },
    maxRetries: 0,
    retryDelayMs: 0,
  });

  const [r1, r2] = await Promise.allSettled([
    notificationService.retryNotification("n-race"),
    notificationService.retryNotification("n-race"),
  ]);

  const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
  const rejected = [r1, r2].filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof ConflictError);
  assert.equal(deliveryCount, 1);
});

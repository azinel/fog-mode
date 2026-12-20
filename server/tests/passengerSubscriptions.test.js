import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GetSubscriptionAttributesCommand,
  ListSubscriptionsByTopicCommand,
  PublishCommand,
  SetSubscriptionAttributesCommand,
  SubscribeCommand,
  UnsubscribeCommand,
} from "@aws-sdk/client-sns";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createLogger } from "../src/utils/logger.js";
import { createMonitoringLambdaHandler } from "../src/lambda/monitoring.handler.js";
import { createJourneyRepository } from "../src/repositories/journey.repository.js";
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";

const TOPIC_ARN = "arn:aws:sns:ap-southeast-2:158868409985:fog-mode-monitoring-prod-alerts";

function createInMemorySnsMock() {
  let subSeq = 0;
  let msgSeq = 0;
  const subscriptions = new Map(); // arn -> { Endpoint, Protocol, SubscriptionArn, pending, FilterPolicy, FilterPolicyScope }
  const published = [];
  const commands = [];

  function findByArn(arn) {
    return subscriptions.get(arn) || null;
  }

  function deliverMatchingMessages(publishInput) {
    const attrJourneyId = publishInput.MessageAttributes?.journeyId?.StringValue;
    const deliveredTo = [];
    for (const sub of subscriptions.values()) {
      if (sub.pending) continue;
      if (!sub.FilterPolicy) {
        deliveredTo.push(sub.Endpoint);
        continue;
      }
      const policy = JSON.parse(sub.FilterPolicy);
      if (Array.isArray(policy.journeyId) && policy.journeyId.includes(attrJourneyId)) {
        deliveredTo.push(sub.Endpoint);
      }
    }
    return deliveredTo;
  }

  const client = {
    async send(cmd) {
      commands.push(cmd);

      if (cmd instanceof ListSubscriptionsByTopicCommand) {
        return {
          Subscriptions: Array.from(subscriptions.values()).map((s) => ({
            SubscriptionArn: s.pending ? "PendingConfirmation" : s.SubscriptionArn,
            Protocol: s.Protocol,
            Endpoint: s.Endpoint,
            TopicArn: TOPIC_ARN,
          })),
        };
      }

      if (cmd instanceof SubscribeCommand) {
        const existing = Array.from(subscriptions.values()).find(
          (s) => s.Endpoint === cmd.input.Endpoint && s.Protocol === cmd.input.Protocol
        );
        if (existing) {
          return {
            SubscriptionArn: existing.pending
              ? "PendingConfirmation"
              : existing.SubscriptionArn,
          };
        }
        subSeq += 1;
        const realArn = `${TOPIC_ARN}:sub-${subSeq}`;
        subscriptions.set(realArn, {
          SubscriptionArn: realArn,
          Protocol: cmd.input.Protocol,
          Endpoint: cmd.input.Endpoint,
          pending: true,
          FilterPolicy: cmd.input.Attributes?.FilterPolicy || null,
          FilterPolicyScope: cmd.input.Attributes?.FilterPolicyScope || null,
        });
        return { SubscriptionArn: "PendingConfirmation" };
      }

      if (cmd instanceof GetSubscriptionAttributesCommand) {
        const sub = findByArn(cmd.input.SubscriptionArn);
        if (!sub) {
          const err = new Error("Not found");
          err.name = "NotFoundException";
          throw err;
        }
        return {
          Attributes: {
            SubscriptionArn: sub.SubscriptionArn,
            Endpoint: sub.Endpoint,
            Protocol: sub.Protocol,
            PendingConfirmation: sub.pending ? "true" : "false",
            ...(sub.FilterPolicy ? { FilterPolicy: sub.FilterPolicy } : {}),
            ...(sub.FilterPolicyScope ? { FilterPolicyScope: sub.FilterPolicyScope } : {}),
          },
        };
      }

      if (cmd instanceof SetSubscriptionAttributesCommand) {
        const sub = findByArn(cmd.input.SubscriptionArn);
        if (!sub) {
          const err = new Error("Not found");
          err.name = "NotFoundException";
          throw err;
        }
        if (cmd.input.AttributeName === "FilterPolicy") {
          sub.FilterPolicy = cmd.input.AttributeValue;
        } else if (cmd.input.AttributeName === "FilterPolicyScope") {
          sub.FilterPolicyScope = cmd.input.AttributeValue;
        }
        return {};
      }

      if (cmd instanceof UnsubscribeCommand) {
        subscriptions.delete(cmd.input.SubscriptionArn);
        return {};
      }

      if (cmd instanceof PublishCommand) {
        msgSeq += 1;
        const deliveredTo = deliverMatchingMessages(cmd.input);
        published.push({ input: cmd.input, deliveredTo, messageId: `msg-${msgSeq}` });
        return { MessageId: `msg-${msgSeq}` };
      }

      return {};
    },
  };

  return {
    client,
    commands,
    published,
    subscriptions,
    confirmEmail(email) {
      for (const sub of subscriptions.values()) {
        if (sub.Endpoint === email) {
          sub.pending = false;
        }
      }
    },
    subscribeCalls() {
      return commands.filter((c) => c instanceof SubscribeCommand);
    },
  };
}

function createMockDynamo() {
  const table = new Map();
  const keyOf = (pk, sk) => `${pk}::${sk}`;

  return {
    table,
    async send(cmd) {
      if (cmd instanceof PutCommand) {
        const item = cmd.input.Item;
        const k = keyOf(item.PK, item.SK);
        if (
          cmd.input.ConditionExpression?.includes("attribute_not_exists(PK)") &&
          table.has(k)
        ) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        table.set(k, structuredClone(item));
        return {};
      }
      if (cmd instanceof GetCommand) {
        const item = table.get(keyOf(cmd.input.Key.PK, cmd.input.Key.SK));
        return { Item: item ? structuredClone(item) : undefined };
      }
      if (cmd instanceof DeleteCommand) {
        const k = keyOf(cmd.input.Key.PK, cmd.input.Key.SK);
        if (!table.has(k)) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        const existing = table.get(k);
        table.delete(k);
        return { Attributes: structuredClone(existing) };
      }
      if (cmd instanceof ScanCommand) {
        const targetType = cmd.input.ExpressionAttributeValues?.[":entityType"];
        const items = Array.from(table.values()).filter(
          (i) => !targetType || i.entityType === targetType
        );
        return { Items: items.map((i) => structuredClone(i)) };
      }
      if (cmd instanceof QueryCommand) {
        const pk = cmd.input.ExpressionAttributeValues?.[":pk"];
        const sk = cmd.input.ExpressionAttributeValues?.[":sk"];
        const isBeginsWith = String(cmd.input.KeyConditionExpression || "").includes(
          "begins_with"
        );
        const items = Array.from(table.values()).filter((i) => {
          if (cmd.input.IndexName === "GSI1") {
            if (i.GSI1PK !== pk) return false;
            if (sk === undefined) return true;
            return isBeginsWith
              ? String(i.GSI1SK || "").startsWith(sk)
              : i.GSI1SK === sk;
          }
          return i.PK === pk;
        });
        return { Items: items.map((i) => structuredClone(i)) };
      }
      if (cmd instanceof TransactWriteCommand) {
        for (const entry of cmd.input.TransactItems) {
          const item = entry.Put.Item;
          if (table.has(keyOf(item.PK, item.SK))) {
            const err = new Error("Transaction cancelled");
            err.name = "TransactionCanceledException";
            err.CancellationReasons = [{ Code: "ConditionalCheckFailed" }];
            throw err;
          }
        }
        for (const entry of cmd.input.TransactItems) {
          const item = entry.Put.Item;
          table.set(keyOf(item.PK, item.SK), structuredClone(item));
        }
        return {};
      }
      return {};
    },
  };
}

function makeRailcoreFetch(getDelayByTrain) {
  return async (url) => {
    const match = url.match(/\/trains\/(\d+)\//);
    const trainNumber = match ? match[1] : "69188";
    const delayMin = getDelayByTrain(trainNumber);
    const nowIso = new Date().toISOString();
    const isInbound = trainNumber === "69188" || trainNumber === "20962";
    const actualMinute = String(delayMin).padStart(2, "0");

    return new Response(
      JSON.stringify({
        data: {
          train_number: trainNumber,
          freshness: { state: "FRESH", retrieved_at: nowIso },
          stations: [
            {
              station_code: "RTM",
              station_name: "Ratlam Junction",
              stop_type: "INTERMEDIATE",
              sta: "2026-12-20T18:00:00+05:30",
              std: "2026-12-20T18:30:00+05:30",
              actual_arrival: isInbound
                ? `2026-12-20T18:${actualMinute}:00+05:30`
                : "2026-12-20T18:00:00+05:30",
              actual_departure: "2026-12-20T18:30:00+05:30",
              delay_arrival_minutes: isInbound ? delayMin : 0,
              delay_departure_minutes: 0,
              timing_basis: "ACTUAL",
            },
          ],
        },
      }),
      { status: 200 }
    );
  };
}

test("Full passenger email flow: Add Journey -> Subscribe -> Confirm -> EventBridge -> Transition -> SNS -> Correct Passenger Only", async () => {
  const snsMock = createInMemorySnsMock();
  const docClient = createMockDynamo();
  const logger = createLogger({ level: "silent" });
  const env = {
    NODE_ENV: "production",
    LOG_LEVEL: "silent",
    AWS_REGION: "ap-southeast-2",
    JOURNEY_STORAGE_DRIVER: "dynamodb",
    DYNAMODB_TABLE_NAME: "fog-mode-data",
    RAILCORE_KEY: "test-secret-key",
    MONITORING_ENABLED: "false",
    MONITORING_SCHEDULER_MODE: "external",
    NOTIFICATION_PROVIDER: "sns",
    SNS_TOPIC_ARN: TOPIC_ARN,
    NOTIFICATION_MAX_RETRIES: "1",
    NOTIFICATION_RETRY_DELAY_MS: "0",
  };
  const config = loadConfig(env, { loadDotenv: false });

  let aliceDelay = 5;
  let bobDelay = 5;
  const fetchImpl = makeRailcoreFetch((trainNumber) =>
    trainNumber === "69188" ? aliceDelay : trainNumber === "20962" ? bobDelay : 0
  );

  const app = createApp({
    config,
    logger,
    services: {
      dynamoDocClient: docClient,
      snsClient: snsMock.client,
      fetchImpl,
    },
  });
  const lambdaHandler = createMonitoringLambdaHandler({
    env,
    logger,
    docClient,
    snsClient: snsMock.client,
    fetchImpl,
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Missing email is rejected on POST /api/v1/journeys
    const missingEmailRes = await fetch(`${baseUrl}/api/v1/journeys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstTrainNumber: "69188",
        connectingTrainNumber: "12951",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-20",
      }),
    });
    assert.equal(missingEmailRes.status, 400);

    // 2. Alice adds Journey A -> SNS subscribes with journeyId filter -> PendingConfirmation
    const aliceRes = await fetch(`${baseUrl}/api/v1/journeys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstTrainNumber: "69188",
        connectingTrainNumber: "12951",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-20",
        passengerEmail: "Alice@Example.com",
      }),
    });
    assert.equal(aliceRes.status, 201);
    const aliceJourney = (await aliceRes.json()).data;
    assert.equal(aliceJourney.passengerEmail, "alice@example.com");
    assert.equal(aliceJourney.notificationSubscriptionStatus, "PENDING_CONFIRMATION");
    assert.equal(aliceJourney.notificationSubscriptionArn, null);
    assert.equal(snsMock.subscribeCalls().length, 1);
    const aliceFilterAtCreate = JSON.parse(
      snsMock.subscribeCalls()[0].input.Attributes.FilterPolicy
    );
    assert.deepEqual(aliceFilterAtCreate, { journeyId: [aliceJourney.id] });

    // 3. Bob adds Journey B -> separate SNS subscription scoped ONLY to Bob's journey ID
    const bobRes = await fetch(`${baseUrl}/api/v1/journeys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstTrainNumber: "20962",
        connectingTrainNumber: "19038",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-20",
        passengerEmail: "bob@example.com",
      }),
    });
    assert.equal(bobRes.status, 201);
    const bobJourney = (await bobRes.json()).data;
    assert.equal(snsMock.subscribeCalls().length, 2);

    // 4. Alice confirms subscription and clicks Check Status -> CONFIRMED
    snsMock.confirmEmail("alice@example.com");
    const syncAliceRes = await fetch(
      `${baseUrl}/api/v1/journeys/${aliceJourney.id}/subscription/sync`,
      { method: "POST" }
    );
    assert.equal(syncAliceRes.status, 200);
    const syncedAlice = (await syncAliceRes.json()).data;
    assert.equal(syncedAlice.notificationSubscriptionStatus, "CONFIRMED");
    assert.ok(syncedAlice.notificationSubscriptionArn?.startsWith("arn:"));

    // 5. EventBridge baseline check -> SAFE for both
    const baseline = await lambdaHandler(
      { source: "aws.events", id: "eb-1" },
      { awsRequestId: "r-1" }
    );
    assert.equal(baseline.transitionCount, 0);
    assert.equal(snsMock.published.length, 0);

    // 6. Both Alice and Bob transition SAFE -> AT_RISK:
    //    - Alice (CONFIRMED) receives ONLY her own alert via SNS
    //    - Bob (PENDING_CONFIRMATION) is NOT falsely marked SENT and nothing is published for Bob
    aliceDelay = 25;
    bobDelay = 25;
    const cycle2 = await lambdaHandler(
      { source: "aws.events", id: "eb-2" },
      { awsRequestId: "r-2" }
    );
    assert.equal(cycle2.transitionCount, 2);
    assert.equal(snsMock.published.length, 1);
    assert.equal(
      snsMock.published[0].input.MessageAttributes.journeyId.StringValue,
      aliceJourney.id
    );
    assert.deepEqual(snsMock.published[0].deliveredTo, ["alice@example.com"]);
    assert.equal(
      snsMock.published[0].input.Message.includes("alice@example.com"),
      false
    );

    const aliceNotifs = (
      await (await fetch(`${baseUrl}/api/v1/notifications?journeyId=${aliceJourney.id}`)).json()
    ).data;
    assert.equal(aliceNotifs[0].status, "SENT");

    const bobNotifs = (
      await (await fetch(`${baseUrl}/api/v1/notifications?journeyId=${bobJourney.id}`)).json()
    ).data;
    assert.equal(bobNotifs[0].status, "PENDING");
    assert.match(bobNotifs[0].lastError, /confirmation/i);

    // 7. Bob confirms later and retries his notification -> delivers ONLY to Bob (never Alice!)
    snsMock.confirmEmail("bob@example.com");
    const retryBobRes = await fetch(
      `${baseUrl}/api/v1/notifications/${bobNotifs[0].id}/retry`,
      { method: "POST" }
    );
    assert.equal(retryBobRes.status, 200);
    const retriedBob = (await retryBobRes.json()).data;
    assert.equal(retriedBob.status, "SENT");
    assert.equal(snsMock.published.length, 2);
    assert.deepEqual(snsMock.published[1].deliveredTo, ["bob@example.com"]);

    // 8. Adding a second journey for Alice reuses her existing subscription (no duplicate SubscribeCommand!)
    const aliceSecondRes = await fetch(`${baseUrl}/api/v1/journeys`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstTrainNumber: "12954",
        connectingTrainNumber: "12215",
        interchangeStationCode: "KOTA",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-21",
        passengerEmail: "alice@example.com",
      }),
    });
    assert.equal(aliceSecondRes.status, 201);
    const aliceSecond = (await aliceSecondRes.json()).data;
    assert.equal(aliceSecond.notificationSubscriptionStatus, "CONFIRMED");
    assert.equal(snsMock.subscribeCalls().length, 2); // still only Alice + Bob!

    const aliceSub = Array.from(snsMock.subscriptions.values()).find(
      (s) => s.Endpoint === "alice@example.com"
    );
    assert.deepEqual(JSON.parse(aliceSub.FilterPolicy), {
      journeyId: [aliceJourney.id, aliceSecond.id].sort(),
    });

    // 9. Legacy journey without email can add one via Edit Journey (PATCH)
    const journeyRepo = createJourneyRepository({ config, docClient, logger });
    const legacy = await journeyRepo.create({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      firstTrainNumber: "12002",
      connectingTrainNumber: "12618",
      interchangeStationCode: "BPL",
      minimumTransferMinutes: 20,
      journeyDate: "2026-12-22",
      monitoringStatus: "ACTIVE",
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
    });
    const patchedLegacyRes = await fetch(`${baseUrl}/api/v1/journeys/${legacy.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passengerEmail: "legacy@example.com" }),
    });
    assert.equal(patchedLegacyRes.status, 200);
    const patchedLegacy = (await patchedLegacyRes.json()).data;
    assert.equal(patchedLegacy.passengerEmail, "legacy@example.com");
    assert.equal(patchedLegacy.notificationSubscriptionStatus, "PENDING_CONFIRMATION");
    assert.equal(snsMock.subscribeCalls().length, 3);

    // 10. Deleting one of Alice's journeys updates her filter policy without unsubscribing her other journey
    const delRes = await fetch(`${baseUrl}/api/v1/journeys/${aliceSecond.id}`, {
      method: "DELETE",
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(JSON.parse(aliceSub.FilterPolicy), {
      journeyId: [aliceJourney.id],
    });
  } finally {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test("Legacy journey without passengerEmail never broadcasts to SNS", async () => {
  const snsMock = createInMemorySnsMock();
  const docClient = createMockDynamo();
  const logger = createLogger({ level: "silent" });
  const env = {
    NODE_ENV: "production",
    LOG_LEVEL: "silent",
    AWS_REGION: "ap-southeast-2",
    JOURNEY_STORAGE_DRIVER: "dynamodb",
    DYNAMODB_TABLE_NAME: "fog-mode-data",
    RAILCORE_KEY: "test-secret-key",
    MONITORING_ENABLED: "false",
    MONITORING_SCHEDULER_MODE: "external",
    NOTIFICATION_PROVIDER: "sns",
    SNS_TOPIC_ARN: TOPIC_ARN,
  };
  const config = loadConfig(env, { loadDotenv: false });
  const journeyRepo = createJourneyRepository({ config, docClient, logger });

  const legacyJourney = await journeyRepo.create({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 15,
    journeyDate: "2026-12-20",
    monitoringStatus: "ACTIVE",
    latestRisk: "SAFE",
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
  });

  const lambdaHandler = createMonitoringLambdaHandler({
    env,
    logger,
    docClient,
    snsClient: snsMock.client,
    fetchImpl: makeRailcoreFetch((trainNumber) => (trainNumber === "69188" ? 25 : 0)),
  });

  const res = await lambdaHandler(
    { source: "aws.events", id: "eb-legacy" },
    { awsRequestId: "r-legacy" }
  );
  assert.equal(res.transitionCount, 1);
  assert.equal(snsMock.published.length, 0);

  // Verify notification persisted as FAILED (never SENT)
  const storedNotifs = Array.from(docClient.table.values()).filter(
    (item) => item.entityType === "NOTIFICATION" && item.journeyId === legacyJourney.id
  );
  assert.equal(storedNotifs.length, 1);
  assert.equal(storedNotifs[0].status, "FAILED");
  assert.match(storedNotifs[0].lastError, /email/i);
});

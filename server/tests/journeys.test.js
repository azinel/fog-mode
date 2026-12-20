import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createLogger } from "../src/utils/logger.js";
import { createFileJourneyRepository } from "../src/repositories/fileJourney.repository.js";
import { createDynamoJourneyRepository } from "../src/repositories/dynamoJourney.repository.js";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConflictError, NotFoundError, StorageError } from "../src/utils/errors.js";

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fog-mode-journeys-"));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function withJourneyServer({ tempDir, fetchImpl, services = {} }, fn) {
  const storagePath = path.join(tempDir, "journeys.json");
  const config = loadConfig(
    {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      RAILCORE_KEY: "test-journey-secret-key",
      JOURNEY_STORAGE_DRIVER: "file",
      JOURNEY_STORAGE_PATH: storagePath,
    },
    { loadDotenv: false }
  );

  const logger = createLogger({ level: "silent" });
  const app = createApp({
    config,
    logger,
    services: { fetchImpl, ...services },
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(baseUrl, storagePath);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("fileJourneyRepository persists journeys across repository restarts and handles concurrent writes", async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, "nested", "journeys.json");
    const repo1 = createFileJourneyRepository({ filePath });

    await Promise.all([
      repo1.create({
        id: "11111111-1111-4111-8111-111111111111",
        firstTrainNumber: "69188",
        connectingTrainNumber: "12951",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-18",
        monitoringStatus: "ACTIVE",
        createdAt: "2026-12-17T10:00:00.000Z",
        updatedAt: "2026-12-17T10:00:00.000Z",
      }),
      repo1.create({
        id: "22222222-2222-4222-8222-222222222222",
        firstTrainNumber: "20962",
        connectingTrainNumber: "19038",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 20,
        journeyDate: "2026-12-19",
        monitoringStatus: "PAUSED",
        createdAt: "2026-12-17T10:01:00.000Z",
        updatedAt: "2026-12-17T10:01:00.000Z",
      }),
    ]);

    // Simulate process restart with a fresh repository instance pointing to the same file
    const repo2 = createFileJourneyRepository({ filePath });
    const all = await repo2.findAll();
    assert.equal(all.length, 2);
    assert.equal(all[0].firstTrainNumber, "69188");
    assert.equal(all[1].firstTrainNumber, "20962");
  });
});

test("fileJourneyRepository throws StorageError on corrupted storage file without leaking paths", async () => {
  await withTempDir(async (dir) => {
    const filePath = path.join(dir, "corrupted.json");
    await fs.writeFile(filePath, "{not-valid-json", "utf8");

    const repo = createFileJourneyRepository({ filePath });
    await assert.rejects(
      () => repo.findAll(),
      (err) => err instanceof StorageError && !err.message.includes(dir)
    );
  });
});

test("dynamoJourneyRepository uses DynamoDB single-table keys and maps errors cleanly", async () => {
  const sentCommands = [];
  const store = new Map();

  const mockDocClient = {
    async send(command) {
      sentCommands.push(command);
      if (command instanceof PutCommand) {
        const item = command.input.Item;
        if (
          command.input.ConditionExpression === "attribute_not_exists(PK)" &&
          store.has(item.PK)
        ) {
          const err = new Error("Condition failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        store.set(item.PK, item);
        return {};
      }
      if (command instanceof GetCommand) {
        return { Item: store.get(command.input.Key.PK) };
      }
      if (command instanceof DeleteCommand) {
        const key = command.input.Key.PK;
        if (!store.has(key)) {
          const err = new Error("Condition failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        const existing = store.get(key);
        store.delete(key);
        return { Attributes: existing };
      }
      if (command instanceof ScanCommand) {
        return { Items: Array.from(store.values()) };
      }
      if (command instanceof QueryCommand) {
        const pk = command.input.ExpressionAttributeValues[":pk"];
        const sk = command.input.ExpressionAttributeValues[":sk"];
        return {
          Items: Array.from(store.values()).filter(
            (i) => i.GSI1PK === pk && i.GSI1SK === sk
          ),
        };
      }
      return {};
    },
  };

  const repo = createDynamoJourneyRepository({
    docClient: mockDocClient,
    tableName: "fog-mode-journeys",
  });

  const journey = {
    id: "33333333-3333-4333-8333-333333333333",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    minimumTransferMinutes: 10,
    journeyDate: "2026-12-18",
    monitoringStatus: "ACTIVE",
    createdAt: "2026-12-17T10:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
  };

  await repo.create(journey);
  assert.equal(sentCommands[0].input.Item.PK, `JOURNEY#${journey.id}`);
  assert.equal(sentCommands[0].input.Item.SK, "METADATA");

  await assert.rejects(
    () => repo.create(journey),
    (err) => err instanceof ConflictError
  );

  const dup = await repo.findDuplicate({
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-18",
  });
  assert.equal(dup.id, journey.id);

  await repo.delete(journey.id);
  await assert.rejects(
    () => repo.delete(journey.id),
    (err) => err instanceof NotFoundError
  );
});

test("Journey CRUD endpoints create, list, filter, update, delete, and prevent duplicates", async () => {
  await withTempDir(async (tempDir) => {
    await withJourneyServer({ tempDir }, async (baseUrl, storagePath) => {
      // Create
      const createRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "rtm",
          minimumTransferMinutes: 15,
          journeyDate: "2026-12-18",
          passengerEmail: "Passenger@Example.com",
        }),
      });
      const createBody = await createRes.json();
      assert.equal(createRes.status, 201);
      const created = createBody.data;
      assert.ok(created.id);
      assert.equal(created.interchangeStationCode, "RTM");
      assert.equal(created.passengerEmail, "passenger@example.com");
      assert.equal(created.notificationSubscriptionStatus, "PENDING_CONFIRMATION");
      assert.equal(created.monitoringStatus, "ACTIVE");
      assert.equal(created.minimumTransferMinutes, 15);
      assert.ok(created.createdAt);
      assert.ok(created.updatedAt);

      // Verify persisted on disk
      const persistedRaw = JSON.parse(await fs.readFile(storagePath, "utf8"));
      assert.equal(persistedRaw.items.length, 1);

      // Duplicate prevention
      const dupRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          journeyDate: "2026-12-18",
          passengerEmail: "passenger@example.com",
        }),
      });
      const dupBody = await dupRes.json();
      assert.equal(dupRes.status, 409);
      assert.equal(dupBody.error.code, "CONFLICT");

      // List & filter
      const listRes = await fetch(
        `${baseUrl}/api/v1/journeys?monitoringStatus=active&journeyDate=2026-12-18`
      );
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listBody.data.length, 1);
      assert.equal(listBody.data[0].id, created.id);

      const emptyListRes = await fetch(
        `${baseUrl}/api/v1/journeys?monitoringStatus=PAUSED`
      );
      assert.equal((await emptyListRes.json()).data.length, 0);

      // Get by ID
      const getRes = await fetch(`${baseUrl}/api/v1/journeys/${created.id}`);
      const getBody = await getRes.json();
      assert.equal(getRes.status, 200);
      assert.equal(getBody.data.id, created.id);

      // Update (PATCH)
      const patchRes = await fetch(`${baseUrl}/api/v1/journeys/${created.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          minimumTransferMinutes: 25,
          monitoringStatus: "paused",
        }),
      });
      const patchBody = await patchRes.json();
      assert.equal(patchRes.status, 200);
      assert.equal(patchBody.data.minimumTransferMinutes, 25);
      assert.equal(patchBody.data.monitoringStatus, "PAUSED");
      assert.equal(patchBody.data.createdAt, created.createdAt);

      // Delete
      const delRes = await fetch(`${baseUrl}/api/v1/journeys/${created.id}`, {
        method: "DELETE",
      });
      const delBody = await delRes.json();
      assert.equal(delRes.status, 200);
      assert.deepEqual(delBody.data, { deleted: true, id: created.id });

      // Confirm 404 after delete
      const afterDelRes = await fetch(`${baseUrl}/api/v1/journeys/${created.id}`);
      assert.equal(afterDelRes.status, 404);
    });
  });
});

test("Journey endpoints validate fields, invalid IDs, calendar dates, and empty patches", async () => {
  await withTempDir(async (tempDir) => {
    await withJourneyServer({ tempDir }, async (baseUrl) => {
      // Same first & connecting train
      const sameTrainRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "69188",
          interchangeStationCode: "RTM",
          journeyDate: "2026-12-18",
        }),
      });
      assert.equal(sameTrainRes.status, 400);

      // Invalid calendar date (Feb 30)
      const badCalRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          journeyDate: "2026-02-30",
        }),
      });
      assert.equal(badCalRes.status, 400);

      // Invalid train number & buffer
      const badFieldsRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "abc",
          connectingTrainNumber: "12",
          interchangeStationCode: "TOOLONGSTATION",
          minimumTransferMinutes: -5,
          journeyDate: "2026-12-18",
        }),
      });
      assert.equal(badFieldsRes.status, 400);

      // Invalid ID format on GET / PATCH / DELETE
      for (const method of ["GET", "PATCH", "DELETE"]) {
        const res = await fetch(`${baseUrl}/api/v1/journeys/not-a-valid-uuid`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: method === "PATCH" ? JSON.stringify({ minimumTransferMinutes: 10 }) : undefined,
        });
        const body = await res.json();
        assert.equal(res.status, 400);
        assert.equal(body.error.code, "VALIDATION_ERROR");
      }

      // Valid UUID but missing resource
      const missingId = "99999999-9999-4999-8999-999999999999";
      const notFoundRes = await fetch(`${baseUrl}/api/v1/journeys/${missingId}`);
      assert.equal(notFoundRes.status, 404);

      // Empty PATCH body
      const createRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          journeyDate: "2026-12-18",
          passengerEmail: "passenger@example.com",
        }),
      });
      const { id } = (await createRes.json()).data;

      const emptyPatchRes = await fetch(`${baseUrl}/api/v1/journeys/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(emptyPatchRes.status, 400);
    });
  });
});

test("GET /api/v1/journeys/:id?includeRisk=true integrates with RailCore and connectionRiskService", async () => {
  const nowIso = new Date().toISOString();
  const mockFetch = async (url) => {
    if (url.endsWith("/trains/69188/live")) {
      return new Response(
        JSON.stringify({
          data: {
            train_number: "69188",
            freshness: { state: "FRESH", retrieved_at: nowIso },
            stations: [
              {
                station_code: "RTM",
                station_name: "Ratlam Junction",
                stop_type: "DESTINATION",
                sta: "2026-12-18T18:00:00+05:30",
                actual_arrival: "2026-12-18T18:05:00+05:30",
                delay_arrival_minutes: 5,
                timing_basis: "ACTUAL",
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        data: {
          train_number: "12951",
          freshness: { state: "FRESH", retrieved_at: nowIso },
          stations: [
            {
              station_code: "RTM",
              station_name: "Ratlam Junction",
              stop_type: "INTERMEDIATE",
              std: "2026-12-18T18:30:00+05:30",
              actual_departure: "2026-12-18T18:30:00+05:30",
              delay_departure_minutes: 0,
              timing_basis: "CONFIRMED",
            },
          ],
        },
      }),
      { status: 200 }
    );
  };

  await withTempDir(async (tempDir) => {
    await withJourneyServer({ tempDir, fetchImpl: mockFetch }, async (baseUrl) => {
      const createRes = await fetch(`${baseUrl}/api/v1/journeys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          minimumTransferMinutes: 15,
          journeyDate: "2026-12-18",
          passengerEmail: "passenger@example.com",
        }),
      });
      const { id } = (await createRes.json()).data;

      const riskRes = await fetch(
        `${baseUrl}/api/v1/journeys/${id}?includeRisk=true`
      );
      const riskBody = await riskRes.json();

      assert.equal(riskRes.status, 200);
      assert.equal(riskBody.data.id, id);
      assert.equal(riskBody.data.riskAssessment.risk, "SAFE");
      assert.equal(riskBody.data.riskAssessment.availableMinutes, 25);
      assert.equal(riskBody.data.riskAssessment.remainingBufferMinutes, 10);
    });
  });
});

test("Journey endpoints return safe 500 STORAGE_ERROR when repository fails", async () => {
  const failingRepo = {
    async findAll() {
      throw new StorageError("Storage operation failed");
    },
  };

  await withTempDir(async (tempDir) => {
    await withJourneyServer(
      { tempDir, services: { journeyRepository: failingRepo } },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/v1/journeys`);
        const body = await res.json();
        assert.equal(res.status, 500);
        assert.equal(body.error.code, "STORAGE_ERROR");
      }
    );
  });
});

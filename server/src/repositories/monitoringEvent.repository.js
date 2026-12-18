import fs from "node:fs/promises";
import path from "node:path";
import {
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { StorageError } from "../utils/errors.js";
import {
  executeDynamoCommand,
  isConditionalFailure,
  paginateDynamoItems,
} from "./dynamo.helpers.js";
import { buildJourneyPk } from "./journey.mapper.js";

const EVENT_STORAGE_ERROR = "Monitoring event storage operation failed";
const EVENT_LOG_LABEL = "DynamoDB monitoring event storage error";

function buildEventKeyLockPk(eventKey) {
  return `EVENT_KEY#${eventKey}`;
}

function toDynamoEventItem(event) {
  return {
    PK: buildJourneyPk(event.journeyId),
    SK: `EVENT#${event.detectedAt}#${event.id}`,
    GSI1PK: "MONITORING_EVENTS",
    GSI1SK: `${event.detectedAt}#${event.id}`,
    entityType: "MONITORING_EVENT",
    ...event,
  };
}

function fromDynamoEventItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }
  return {
    id: item.id,
    journeyId: item.journeyId,
    cycleId: item.cycleId,
    previousRisk: item.previousRisk,
    newRisk: item.newRisk,
    direction: item.direction,
    eventKey: item.eventKey,
    reasons: item.reasons,
    assessment: item.assessment,
    detectedAt: item.detectedAt,
  };
}

/**
 * Persistent JSON file repository for risk transition events.
 */
export function createFileMonitoringEventRepository({ filePath, logger }) {
  const resolvedPath = path.resolve(filePath);
  let writeQueue = Promise.resolve();

  function enqueue(operation) {
    const next = writeQueue.then(operation, operation);
    writeQueue = next.catch(() => {});
    return next;
  }

  async function readItems() {
    let raw;
    try {
      raw = await fs.readFile(resolvedPath, "utf8");
    } catch (err) {
      if (err?.code === "ENOENT") {
        return [];
      }
      logger?.error("Failed to read monitoring events file", { err });
      throw new StorageError("Failed to read monitoring event storage");
    }

    if (!raw.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error("Invalid monitoring events storage structure");
      }
      return parsed.items;
    } catch (err) {
      logger?.error("Corrupted monitoring events storage data", { err });
      throw new StorageError("Monitoring event storage is corrupted or unreadable");
    }
  }

  async function writeItems(items) {
    const dir = path.dirname(resolvedPath);
    const tempPath = path.join(
      dir,
      `.${path.basename(resolvedPath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
        .toString(16)
        .slice(2)}`
    );

    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        tempPath,
        JSON.stringify({ version: 1, items }, null, 2),
        "utf8"
      );
      await fs.rename(tempPath, resolvedPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      logger?.error("Failed to write monitoring events file", { err });
      throw new StorageError("Failed to persist monitoring events");
    }
  }

  return {
    async recordTransition(event) {
      return enqueue(async () => {
        const items = await readItems();

        if (
          event.eventKey &&
          items.some((item) => item.eventKey === event.eventKey)
        ) {
          return { recorded: false, duplicate: true, event: null };
        }

        const latestForJourney = items
          .filter((item) => item.journeyId === event.journeyId)
          .sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)))[0];

        if (
          latestForJourney &&
          latestForJourney.previousRisk === event.previousRisk &&
          latestForJourney.newRisk === event.newRisk &&
          latestForJourney.eventKey === event.eventKey
        ) {
          return { recorded: false, duplicate: true, event: null };
        }

        const dynamoItem = toDynamoEventItem(event);
        items.push(dynamoItem);
        await writeItems(items);
        return {
          recorded: true,
          duplicate: false,
          event: fromDynamoEventItem(dynamoItem),
        };
      });
    },

    async findAll({ journeyId, limit } = {}) {
      return enqueue(async () => {
        const items = await readItems();
        let results = items
          .map(fromDynamoEventItem)
          .filter((event) => (!journeyId ? true : event.journeyId === journeyId))
          .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));

        if (typeof limit === "number" && limit > 0) {
          results = results.slice(0, limit);
        }
        return results;
      });
    },
  };
}

/**
 * DynamoDB adapter for monitoring transition events.
 * Uses TransactWriteCommand with an eventKey uniqueness item to atomically deduplicate transitions.
 */
export function createDynamoMonitoringEventRepository({
  docClient,
  tableName,
  logger,
}) {
  return {
    async recordTransition(event) {
      const item = toDynamoEventItem(event);
      const command = event.eventKey
        ? new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: item,
                  ConditionExpression:
                    "attribute_not_exists(PK) AND attribute_not_exists(SK)",
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    PK: buildEventKeyLockPk(event.eventKey),
                    SK: "UNIQUE",
                    entityType: "MONITORING_EVENT_KEY",
                    eventId: event.id,
                    journeyId: event.journeyId,
                    eventKey: event.eventKey,
                    createdAt: event.detectedAt,
                  },
                  ConditionExpression: "attribute_not_exists(PK)",
                },
              },
            ],
          })
        : new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression:
              "attribute_not_exists(PK) AND attribute_not_exists(SK)",
          });

      try {
        await executeDynamoCommand(docClient, tableName, command, {
          logger,
          logLabel: EVENT_LOG_LABEL,
          storageErrorMessage: EVENT_STORAGE_ERROR,
          rethrowConditional: true,
        });

        return {
          recorded: true,
          duplicate: false,
          event: fromDynamoEventItem(item),
        };
      } catch (err) {
        if (isConditionalFailure(err)) {
          return { recorded: false, duplicate: true, event: null };
        }
        throw err;
      }
    },

    async findAll({ journeyId, limit } = {}) {
      const queryInput = journeyId
        ? {
            TableName: tableName,
            KeyConditionExpression: "PK = :pk AND begins_with(SK, :skPrefix)",
            ExpressionAttributeValues: {
              ":pk": buildJourneyPk(journeyId),
              ":skPrefix": "EVENT#",
            },
            ScanIndexForward: false,
          }
        : {
            TableName: tableName,
            IndexName: "GSI1",
            KeyConditionExpression: "GSI1PK = :pk",
            ExpressionAttributeValues: { ":pk": "MONITORING_EVENTS" },
            ScanIndexForward: false,
          };

      const rawItems = await paginateDynamoItems(
        docClient,
        tableName,
        QueryCommand,
        queryInput,
        {
          logger,
          logLabel: EVENT_LOG_LABEL,
          storageErrorMessage: EVENT_STORAGE_ERROR,
          shouldStop:
            typeof limit === "number" && limit > 0
              ? (items) => items.length >= limit
              : undefined,
        }
      );

      let events = rawItems.map(fromDynamoEventItem);
      if (typeof limit === "number" && limit > 0) {
        events = events.slice(0, limit);
      }
      return events;
    },
  };
}

export function createMonitoringEventRepository({
  config,
  logger,
  docClient,
} = {}) {
  if (config?.journeyStorageDriver === "dynamodb") {
    return createDynamoMonitoringEventRepository({
      docClient,
      tableName: config.dynamoTableName,
      logger,
    });
  }

  return createFileMonitoringEventRepository({
    filePath: config?.monitoringEventsPath || "./data/monitoring-events.json",
    logger,
  });
}

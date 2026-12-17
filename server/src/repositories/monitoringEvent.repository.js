import fs from "node:fs/promises";
import path from "node:path";
import { StorageError } from "../utils/errors.js";
import { buildJourneyPk } from "./journey.mapper.js";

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
 * DynamoDB-compatible adapter for monitoring transition events.
 */
export function createDynamoMonitoringEventRepository({
  docClient,
  tableName,
  logger,
}) {
  function ensureClient() {
    if (!docClient || typeof docClient.send !== "function" || !tableName) {
      throw new StorageError("DynamoDB client or table name is not configured");
    }
  }

  async function execute(commandInput, commandName) {
    ensureClient();
    try {
      return await docClient.send({ type: commandName, input: commandInput });
    } catch (err) {
      if (err?.name === "ConditionalCheckFailedException") {
        throw err;
      }
      logger?.error("DynamoDB monitoring event storage error", { commandName, err });
      throw new StorageError("Monitoring event storage operation failed");
    }
  }

  return {
    async recordTransition(event) {
      const item = toDynamoEventItem(event);
      try {
        await execute(
          {
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)",
          },
          "PutCommand"
        );
        return {
          recorded: true,
          duplicate: false,
          event: fromDynamoEventItem(item),
        };
      } catch (err) {
        if (err?.name === "ConditionalCheckFailedException") {
          return { recorded: false, duplicate: true, event: null };
        }
        throw err;
      }
    },

    async findAll({ journeyId, limit } = {}) {
      const result = journeyId
        ? await execute(
            {
              TableName: tableName,
              KeyConditionExpression: "PK = :pk AND begins_with(SK, :skPrefix)",
              ExpressionAttributeValues: {
                ":pk": buildJourneyPk(journeyId),
                ":skPrefix": "EVENT#",
              },
              ScanIndexForward: false,
            },
            "QueryCommand"
          )
        : await execute(
            {
              TableName: tableName,
              IndexName: "GSI1",
              KeyConditionExpression: "GSI1PK = :pk",
              ExpressionAttributeValues: { ":pk": "MONITORING_EVENTS" },
              ScanIndexForward: false,
            },
            "QueryCommand"
          );

      let events = (Array.isArray(result?.Items) ? result.Items : []).map(
        fromDynamoEventItem
      );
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

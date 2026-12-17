import fs from "node:fs/promises";
import path from "node:path";
import { NotFoundError, StorageError } from "../utils/errors.js";
import { buildJourneyPk } from "./journey.mapper.js";

function toDynamoNotificationItem(notification) {
  return {
    PK: `NOTIFICATION#${notification.id}`,
    SK: "METADATA",
    GSI1PK: buildJourneyPk(notification.journeyId),
    GSI1SK: `NOTIFICATION#${notification.eventTimestamp}#${notification.id}`,
    entityType: "NOTIFICATION",
    ...notification,
  };
}

function fromDynamoNotificationItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }

  return {
    id: item.id,
    eventId: item.eventId,
    dedupeKey: item.dedupeKey,
    type: item.type,
    title: item.title,
    message: item.message,
    journeyId: item.journeyId,
    firstTrainNumber: item.firstTrainNumber,
    connectingTrainNumber: item.connectingTrainNumber,
    interchangeStationCode: item.interchangeStationCode,
    journeyDate: item.journeyDate,
    previousRisk: item.previousRisk,
    riskLevel: item.riskLevel,
    reasons: item.reasons,
    eventTimestamp: item.eventTimestamp,
    status: item.status,
    attemptCount: item.attemptCount,
    maxRetries: item.maxRetries,
    lastError: item.lastError ?? null,
    deliveryReceipt: item.deliveryReceipt ?? null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    sentAt: item.sentAt ?? null,
  };
}

/**
 * Persistent JSON file repository for notification records and deduplication.
 */
export function createFileNotificationRepository({ filePath, logger }) {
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
      logger?.error("Failed to read notifications storage file", { err });
      throw new StorageError("Failed to read notification storage");
    }

    if (!raw.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error("Invalid notifications storage structure");
      }
      return parsed.items;
    } catch (err) {
      logger?.error("Corrupted notifications storage data", { err });
      throw new StorageError("Notification storage is corrupted or unreadable");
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
      logger?.error("Failed to write notifications storage file", { err });
      throw new StorageError("Failed to persist notification data");
    }
  }

  return {
    async createIfNotExists(notification) {
      return enqueue(async () => {
        const items = await readItems();
        const existing = items.find(
          (item) =>
            item.id === notification.id ||
            item.eventId === notification.eventId ||
            (notification.dedupeKey && item.dedupeKey === notification.dedupeKey)
        );

        if (existing) {
          return {
            created: false,
            duplicate: true,
            notification: fromDynamoNotificationItem(existing),
          };
        }

        const dynamoItem = toDynamoNotificationItem(notification);
        items.push(dynamoItem);
        await writeItems(items);
        return {
          created: true,
          duplicate: false,
          notification: fromDynamoNotificationItem(dynamoItem),
        };
      });
    },

    async findById(id) {
      return enqueue(async () => {
        const items = await readItems();
        const found = items.find((item) => item.id === id);
        return found ? fromDynamoNotificationItem(found) : null;
      });
    },

    async findAll({ journeyId, status, type, limit } = {}) {
      return enqueue(async () => {
        const items = await readItems();
        let results = items
          .map(fromDynamoNotificationItem)
          .filter((item) => {
            if (journeyId && item.journeyId !== journeyId) return false;
            if (status && item.status !== status) return false;
            if (type && item.type !== type) return false;
            return true;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        if (typeof limit === "number" && limit > 0) {
          results = results.slice(0, limit);
        }
        return results;
      });
    },

    async update(id, updates) {
      return enqueue(async () => {
        const items = await readItems();
        const index = items.findIndex((item) => item.id === id);

        if (index === -1) {
          throw new NotFoundError(`Notification not found: ${id}`);
        }

        const existing = fromDynamoNotificationItem(items[index]);
        const updated = {
          ...existing,
          ...updates,
          id: existing.id,
          eventId: existing.eventId,
          createdAt: existing.createdAt,
        };
        const dynamoItem = toDynamoNotificationItem(updated);
        items[index] = dynamoItem;
        await writeItems(items);
        return fromDynamoNotificationItem(dynamoItem);
      });
    },
  };
}

/**
 * DynamoDB-compatible repository adapter for notifications.
 */
export function createDynamoNotificationRepository({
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
      logger?.error("DynamoDB notification storage error", { commandName, err });
      throw new StorageError("Notification storage operation failed");
    }
  }

  return {
    async createIfNotExists(notification) {
      const item = toDynamoNotificationItem(notification);
      try {
        await execute(
          {
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_not_exists(PK)",
          },
          "PutCommand"
        );
        return {
          created: true,
          duplicate: false,
          notification: fromDynamoNotificationItem(item),
        };
      } catch (err) {
        if (err?.name === "ConditionalCheckFailedException") {
          const existing = await this.findById(notification.id);
          return {
            created: false,
            duplicate: true,
            notification: existing,
          };
        }
        throw err;
      }
    },

    async findById(id) {
      const result = await execute(
        {
          TableName: tableName,
          Key: { PK: `NOTIFICATION#${id}`, SK: "METADATA" },
        },
        "GetCommand"
      );
      return result?.Item ? fromDynamoNotificationItem(result.Item) : null;
    },

    async findAll({ journeyId, status, type, limit } = {}) {
      const result = journeyId
        ? await execute(
            {
              TableName: tableName,
              IndexName: "GSI1",
              KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :sk)",
              ExpressionAttributeValues: {
                ":pk": buildJourneyPk(journeyId),
                ":sk": "NOTIFICATION#",
              },
              ScanIndexForward: false,
            },
            "QueryCommand"
          )
        : await execute(
            {
              TableName: tableName,
              FilterExpression: "entityType = :entityType",
              ExpressionAttributeValues: { ":entityType": "NOTIFICATION" },
            },
            "ScanCommand"
          );

      let results = (Array.isArray(result?.Items) ? result.Items : [])
        .map(fromDynamoNotificationItem)
        .filter((item) => {
          if (status && item.status !== status) return false;
          if (type && item.type !== type) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      if (typeof limit === "number" && limit > 0) {
        results = results.slice(0, limit);
      }
      return results;
    },

    async update(id, updates) {
      const existing = await this.findById(id);
      if (!existing) {
        throw new NotFoundError(`Notification not found: ${id}`);
      }

      const updated = {
        ...existing,
        ...updates,
        id: existing.id,
        eventId: existing.eventId,
        createdAt: existing.createdAt,
      };
      const item = toDynamoNotificationItem(updated);

      await execute(
        {
          TableName: tableName,
          Item: item,
          ConditionExpression: "attribute_exists(PK)",
        },
        "PutCommand"
      );
      return fromDynamoNotificationItem(item);
    },
  };
}

export function createNotificationRepository({
  config,
  logger,
  docClient,
} = {}) {
  if (config?.journeyStorageDriver === "dynamodb") {
    return createDynamoNotificationRepository({
      docClient,
      tableName: config.dynamoTableName,
      logger,
    });
  }

  return createFileNotificationRepository({
    filePath: config?.notificationsStoragePath || "./data/notifications.json",
    logger,
  });
}

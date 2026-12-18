import fs from "node:fs/promises";
import path from "node:path";
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConflictError, NotFoundError, StorageError } from "../utils/errors.js";
import {
  executeDynamoCommand,
  isConditionalFailure,
  paginateDynamoItems,
} from "./dynamo.helpers.js";
import { buildJourneyPk } from "./journey.mapper.js";

const NOTIFICATION_STORAGE_ERROR = "Notification storage operation failed";
const NOTIFICATION_LOG_LABEL = "DynamoDB notification storage error";

function buildDedupeLockPk(dedupeKey) {
  return `NOTIFICATION_DEDUPE#${dedupeKey}`;
}

function toDynamoNotificationItem(notification) {
  return {
    PK: `NOTIFICATION#${notification.id}`,
    SK: "METADATA",
    GSI1PK: buildJourneyPk(notification.journeyId),
    GSI1SK: `NOTIFICATION#${notification.eventTimestamp}#${notification.id}`,
    entityType: "NOTIFICATION",
    version: typeof notification.version === "number" ? notification.version : 1,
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
    version: typeof item.version === "number" ? item.version : 1,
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

    async update(id, updates, options = {}) {
      return enqueue(async () => {
        const items = await readItems();
        const index = items.findIndex((item) => item.id === id);

        if (index === -1) {
          throw new NotFoundError(`Notification not found: ${id}`);
        }

        const existing = fromDynamoNotificationItem(items[index]);
        if (
          options?.expectedVersion !== undefined &&
          existing.version !== options.expectedVersion
        ) {
          throw new ConflictError(
            "Notification was modified concurrently; please retry"
          );
        }

        const updated = {
          ...existing,
          ...updates,
          id: existing.id,
          eventId: existing.eventId,
          createdAt: existing.createdAt,
          version: existing.version + 1,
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
 * DynamoDB repository adapter for notifications using AWS SDK v3 commands.
 * Enforces uniqueness on both notification ID and dedupeKey via TransactWriteCommand,
 * paginates queries/scans, and uses optimistic locking on updates.
 */
export function createDynamoNotificationRepository({
  docClient,
  tableName,
  logger,
}) {
  return {
    async createIfNotExists(notification) {
      const item = toDynamoNotificationItem({
        ...notification,
        version:
          typeof notification.version === "number" ? notification.version : 1,
      });

      const command = notification.dedupeKey
        ? new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: item,
                  ConditionExpression: "attribute_not_exists(PK)",
                },
              },
              {
                Put: {
                  TableName: tableName,
                  Item: {
                    PK: buildDedupeLockPk(notification.dedupeKey),
                    SK: "UNIQUE",
                    entityType: "NOTIFICATION_DEDUPE_KEY",
                    notificationId: notification.id,
                    eventId: notification.eventId,
                    dedupeKey: notification.dedupeKey,
                    createdAt: notification.createdAt,
                  },
                  ConditionExpression: "attribute_not_exists(PK)",
                },
              },
            ],
          })
        : new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_not_exists(PK)",
          });

      try {
        await executeDynamoCommand(docClient, tableName, command, {
          logger,
          logLabel: NOTIFICATION_LOG_LABEL,
          storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
          rethrowConditional: true,
        });

        return {
          created: true,
          duplicate: false,
          notification: fromDynamoNotificationItem(item),
        };
      } catch (err) {
        if (isConditionalFailure(err)) {
          let existing = await this.findById(notification.id);
          if (!existing && notification.dedupeKey) {
            const lockResult = await executeDynamoCommand(
              docClient,
              tableName,
              new GetCommand({
                TableName: tableName,
                Key: {
                  PK: buildDedupeLockPk(notification.dedupeKey),
                  SK: "UNIQUE",
                },
              }),
              {
                logger,
                logLabel: NOTIFICATION_LOG_LABEL,
                storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
              }
            );
            if (lockResult?.Item?.notificationId) {
              existing = await this.findById(lockResult.Item.notificationId);
            }
          }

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
      const result = await executeDynamoCommand(
        docClient,
        tableName,
        new GetCommand({
          TableName: tableName,
          Key: { PK: `NOTIFICATION#${id}`, SK: "METADATA" },
        }),
        {
          logger,
          logLabel: NOTIFICATION_LOG_LABEL,
          storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
        }
      );

      return result?.Item ? fromDynamoNotificationItem(result.Item) : null;
    },

    async findAll({ journeyId, status, type, limit } = {}) {
      const rawItems = journeyId
        ? await paginateDynamoItems(
            docClient,
            tableName,
            QueryCommand,
            {
              TableName: tableName,
              IndexName: "GSI1",
              KeyConditionExpression:
                "GSI1PK = :pk AND begins_with(GSI1SK, :sk)",
              ExpressionAttributeValues: {
                ":pk": buildJourneyPk(journeyId),
                ":sk": "NOTIFICATION#",
              },
              ScanIndexForward: false,
            },
            {
              logger,
              logLabel: NOTIFICATION_LOG_LABEL,
              storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
            }
          )
        : await paginateDynamoItems(
            docClient,
            tableName,
            ScanCommand,
            {
              TableName: tableName,
              FilterExpression: "entityType = :entityType",
              ExpressionAttributeValues: { ":entityType": "NOTIFICATION" },
            },
            {
              logger,
              logLabel: NOTIFICATION_LOG_LABEL,
              storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
            }
          );

      let results = rawItems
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

    async update(id, updates, options = {}) {
      const existingResult = await executeDynamoCommand(
        docClient,
        tableName,
        new GetCommand({
          TableName: tableName,
          Key: { PK: `NOTIFICATION#${id}`, SK: "METADATA" },
        }),
        {
          logger,
          logLabel: NOTIFICATION_LOG_LABEL,
          storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
        }
      );

      if (!existingResult?.Item) {
        throw new NotFoundError(`Notification not found: ${id}`);
      }

      const hasStoredVersion = typeof existingResult.Item.version === "number";
      const currentVersion = hasStoredVersion ? existingResult.Item.version : 1;

      if (
        options?.expectedVersion !== undefined &&
        currentVersion !== options.expectedVersion
      ) {
        throw new ConflictError(
          "Notification was modified concurrently; please retry"
        );
      }

      const existing = fromDynamoNotificationItem(existingResult.Item);
      const updated = {
        ...existing,
        ...updates,
        id: existing.id,
        eventId: existing.eventId,
        createdAt: existing.createdAt,
        version: currentVersion + 1,
      };
      const item = toDynamoNotificationItem(updated);

      try {
        await executeDynamoCommand(
          docClient,
          tableName,
          new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression: hasStoredVersion
              ? "attribute_exists(PK) AND #version = :expectedVersion"
              : "attribute_exists(PK) AND attribute_not_exists(#version)",
            ExpressionAttributeNames: { "#version": "version" },
            ...(hasStoredVersion
              ? { ExpressionAttributeValues: { ":expectedVersion": currentVersion } }
              : {}),
          }),
          {
            logger,
            logLabel: NOTIFICATION_LOG_LABEL,
            storageErrorMessage: NOTIFICATION_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );
      } catch (err) {
        if (isConditionalFailure(err)) {
          const latest = await this.findById(id);
          if (!latest) {
            throw new NotFoundError(`Notification not found: ${id}`);
          }
          throw new ConflictError(
            "Notification was modified concurrently; please retry"
          );
        }
        throw err;
      }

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

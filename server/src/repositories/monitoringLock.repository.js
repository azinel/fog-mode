import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { executeDynamoCommand, isConditionalFailure } from "./dynamo.helpers.js";

export const MONITORING_LOCK_PK = "MONITORING_LOCK#CYCLE";
export const MONITORING_LOCK_SK = "LOCK";

const LOCK_STORAGE_ERROR = "Monitoring lock storage operation failed";
const LOCK_LOG_LABEL = "DynamoDB monitoring lock error";

/**
 * Distributed lease-based lock stored in the existing single DynamoDB table.
 * Prevents overlapping monitoring cycles across Lambda invocations and ECS tasks.
 *
 * The item uses PK="MONITORING_LOCK#CYCLE", SK="LOCK" with no GSI1PK so it is
 * ignored by journey, event, and notification queries/scans.
 */
export function createDynamoMonitoringLockRepository({
  docClient,
  tableName,
  logger,
  nowFn = () => Date.now(),
}) {
  return {
    async acquire({ ownerId, trigger = "unknown", ttlMs = 60000 } = {}) {
      const nowMs = nowFn();
      const expiresAtEpochMs = nowMs + ttlMs;
      const acquiredAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(expiresAtEpochMs).toISOString();

      try {
        await executeDynamoCommand(
          docClient,
          tableName,
          new PutCommand({
            TableName: tableName,
            Item: {
              PK: MONITORING_LOCK_PK,
              SK: MONITORING_LOCK_SK,
              entityType: "MONITORING_LOCK",
              ownerId,
              trigger,
              acquiredAt,
              expiresAt,
              expiresAtEpochMs,
              // Epoch seconds for optional DynamoDB TTL cleanup safety net.
              ttl: Math.ceil(expiresAtEpochMs / 1000),
            },
            ConditionExpression:
              "attribute_not_exists(PK) OR expiresAtEpochMs < :nowMs",
            ExpressionAttributeValues: {
              ":nowMs": nowMs,
            },
          }),
          {
            logger,
            logLabel: LOCK_LOG_LABEL,
            storageErrorMessage: LOCK_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );

        return {
          acquired: true,
          ownerId,
          acquiredAt,
          expiresAt,
        };
      } catch (err) {
        if (isConditionalFailure(err)) {
          return {
            acquired: false,
            ownerId: null,
          };
        }
        throw err;
      }
    },

    async release({ ownerId } = {}) {
      try {
        await executeDynamoCommand(
          docClient,
          tableName,
          new DeleteCommand({
            TableName: tableName,
            Key: {
              PK: MONITORING_LOCK_PK,
              SK: MONITORING_LOCK_SK,
            },
            ConditionExpression: "ownerId = :ownerId",
            ExpressionAttributeValues: {
              ":ownerId": ownerId,
            },
          }),
          {
            logger,
            logLabel: LOCK_LOG_LABEL,
            storageErrorMessage: LOCK_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );

        return { released: true };
      } catch (err) {
        if (isConditionalFailure(err)) {
          // Lock already expired or was replaced by another owner.
          return { released: false };
        }
        throw err;
      }
    },
  };
}

/**
 * Selects the monitoring lock repository for the configured storage driver.
 * Returns null for local file storage where single-process locking suffices.
 */
export function createMonitoringLockRepository({
  config,
  logger,
  docClient,
  nowFn,
} = {}) {
  if (config?.journeyStorageDriver === "dynamodb") {
    return createDynamoMonitoringLockRepository({
      docClient,
      tableName: config.dynamoTableName,
      logger,
      nowFn,
    });
  }

  return null;
}

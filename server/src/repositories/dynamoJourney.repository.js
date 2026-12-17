import { ConflictError, NotFoundError, StorageError } from "../utils/errors.js";
import {
  buildCompositeKey,
  buildJourneyPk,
  fromDynamoJourneyItem,
  JOURNEY_SK,
  toDynamoJourneyItem,
} from "./journey.mapper.js";

/**
 * DynamoDB-compatible repository adapter.
 * Accepts an injected AWS SDK v3 DocumentClient-like object (`send(command)`)
 * or command runner without requiring AWS credentials at startup when unused.
 */
export function createDynamoJourneyRepository({ docClient, tableName, logger }) {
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
      logger?.error("DynamoDB journey storage error", { commandName, err });
      throw new StorageError("Journey storage operation failed");
    }
  }

  return {
    async create(journey) {
      const item = toDynamoJourneyItem(journey);
      try {
        await execute(
          {
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_not_exists(PK)",
          },
          "PutCommand"
        );
      } catch (err) {
        if (err?.name === "ConditionalCheckFailedException") {
          throw new ConflictError("Journey with this ID already exists");
        }
        throw err;
      }
      return fromDynamoJourneyItem(item);
    },

    async findById(id) {
      const result = await execute(
        {
          TableName: tableName,
          Key: { PK: buildJourneyPk(id), SK: JOURNEY_SK },
        },
        "GetCommand"
      );
      return result?.Item ? fromDynamoJourneyItem(result.Item) : null;
    },

    async findAll({ monitoringStatus, journeyDate } = {}) {
      const result = await execute(
        {
          TableName: tableName,
          FilterExpression: "entityType = :entityType",
          ExpressionAttributeValues: { ":entityType": "JOURNEY" },
        },
        "ScanCommand"
      );

      const items = Array.isArray(result?.Items) ? result.Items : [];
      return items
        .map(fromDynamoJourneyItem)
        .filter((journey) => {
          if (monitoringStatus && journey.monitoringStatus !== monitoringStatus) {
            return false;
          }
          if (journeyDate && journey.journeyDate !== journeyDate) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async findDuplicate({
      firstTrainNumber,
      connectingTrainNumber,
      interchangeStationCode,
      journeyDate,
      excludeId,
    }) {
      const targetComposite = buildCompositeKey({
        firstTrainNumber,
        connectingTrainNumber,
        interchangeStationCode,
        journeyDate,
      });

      const result = await execute(
        {
          TableName: tableName,
          IndexName: "GSI1",
          KeyConditionExpression: "GSI1PK = :pk AND GSI1SK = :sk",
          ExpressionAttributeValues: {
            ":pk": `DATE#${journeyDate}`,
            ":sk": `COMPOSITE#${targetComposite}`,
          },
        },
        "QueryCommand"
      );

      const items = Array.isArray(result?.Items) ? result.Items : [];
      const match = items
        .map(fromDynamoJourneyItem)
        .find(
          (journey) =>
            journey.id !== excludeId && journey.monitoringStatus !== "ARCHIVED"
        );

      return match || null;
    },

    async update(id, updates) {
      const existing = await this.findById(id);
      if (!existing) {
        throw new NotFoundError(`Journey not found: ${id}`);
      }

      const updatedJourney = {
        ...existing,
        ...updates,
        id: existing.id,
        createdAt: existing.createdAt,
      };
      const item = toDynamoJourneyItem(updatedJourney);

      try {
        await execute(
          {
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_exists(PK)",
          },
          "PutCommand"
        );
      } catch (err) {
        if (err?.name === "ConditionalCheckFailedException") {
          throw new NotFoundError(`Journey not found: ${id}`);
        }
        throw err;
      }

      return fromDynamoJourneyItem(item);
    },

    async delete(id) {
      try {
        const result = await execute(
          {
            TableName: tableName,
            Key: { PK: buildJourneyPk(id), SK: JOURNEY_SK },
            ConditionExpression: "attribute_exists(PK)",
            ReturnValues: "ALL_OLD",
          },
          "DeleteCommand"
        );
        return result?.Attributes
          ? fromDynamoJourneyItem(result.Attributes)
          : { id };
      } catch (err) {
        if (err?.name === "ConditionalCheckFailedException") {
          throw new NotFoundError(`Journey not found: ${id}`);
        }
        throw err;
      }
    },
  };
}

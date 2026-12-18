import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConflictError, NotFoundError } from "../utils/errors.js";
import {
  executeDynamoCommand,
  isConditionalFailure,
  paginateDynamoItems,
} from "./dynamo.helpers.js";
import {
  buildCompositeKey,
  buildJourneyPk,
  fromDynamoJourneyItem,
  JOURNEY_SK,
  toDynamoJourneyItem,
} from "./journey.mapper.js";

const JOURNEY_STORAGE_ERROR = "Journey storage operation failed";
const JOURNEY_LOG_LABEL = "DynamoDB journey storage error";

/**
 * DynamoDB repository adapter using AWS SDK v3 DynamoDBDocumentClient commands.
 */
export function createDynamoJourneyRepository({ docClient, tableName, logger }) {
  return {
    async create(journey) {
      const item = toDynamoJourneyItem({
        ...journey,
        version: typeof journey.version === "number" ? journey.version : 1,
      });

      try {
        await executeDynamoCommand(
          docClient,
          tableName,
          new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression: "attribute_not_exists(PK)",
          }),
          {
            logger,
            logLabel: JOURNEY_LOG_LABEL,
            storageErrorMessage: JOURNEY_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );
      } catch (err) {
        if (isConditionalFailure(err)) {
          throw new ConflictError("Journey with this ID already exists");
        }
        throw err;
      }

      return fromDynamoJourneyItem(item);
    },

    async findById(id) {
      const result = await executeDynamoCommand(
        docClient,
        tableName,
        new GetCommand({
          TableName: tableName,
          Key: { PK: buildJourneyPk(id), SK: JOURNEY_SK },
        }),
        {
          logger,
          logLabel: JOURNEY_LOG_LABEL,
          storageErrorMessage: JOURNEY_STORAGE_ERROR,
        }
      );

      return result?.Item ? fromDynamoJourneyItem(result.Item) : null;
    },

    async findAll({ monitoringStatus, journeyDate } = {}) {
      const rawItems = await paginateDynamoItems(
        docClient,
        tableName,
        ScanCommand,
        {
          TableName: tableName,
          FilterExpression: "entityType = :entityType",
          ExpressionAttributeValues: { ":entityType": "JOURNEY" },
        },
        {
          logger,
          logLabel: JOURNEY_LOG_LABEL,
          storageErrorMessage: JOURNEY_STORAGE_ERROR,
        }
      );

      return rawItems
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

      const rawItems = await paginateDynamoItems(
        docClient,
        tableName,
        QueryCommand,
        {
          TableName: tableName,
          IndexName: "GSI1",
          KeyConditionExpression: "GSI1PK = :pk AND GSI1SK = :sk",
          ExpressionAttributeValues: {
            ":pk": `DATE#${journeyDate}`,
            ":sk": `COMPOSITE#${targetComposite}`,
          },
        },
        {
          logger,
          logLabel: JOURNEY_LOG_LABEL,
          storageErrorMessage: JOURNEY_STORAGE_ERROR,
          shouldStop: (items) =>
            items.some(
              (item) =>
                item.id !== excludeId && item.monitoringStatus !== "ARCHIVED"
            ),
        }
      );

      const match = rawItems
        .map(fromDynamoJourneyItem)
        .find(
          (journey) =>
            journey.id !== excludeId && journey.monitoringStatus !== "ARCHIVED"
        );

      return match || null;
    },

    async update(id, updates, options = {}) {
      const existingResult = await executeDynamoCommand(
        docClient,
        tableName,
        new GetCommand({
          TableName: tableName,
          Key: { PK: buildJourneyPk(id), SK: JOURNEY_SK },
        }),
        {
          logger,
          logLabel: JOURNEY_LOG_LABEL,
          storageErrorMessage: JOURNEY_STORAGE_ERROR,
        }
      );

      if (!existingResult?.Item) {
        throw new NotFoundError(`Journey not found: ${id}`);
      }

      const hasStoredVersion = typeof existingResult.Item.version === "number";
      const currentVersion = hasStoredVersion ? existingResult.Item.version : 1;

      if (
        options?.expectedVersion !== undefined &&
        currentVersion !== options.expectedVersion
      ) {
        throw new ConflictError("Journey was modified concurrently; please retry");
      }

      const existing = fromDynamoJourneyItem(existingResult.Item);
      const updatedJourney = {
        ...existing,
        ...updates,
        id: existing.id,
        createdAt: existing.createdAt,
        version: currentVersion + 1,
      };
      const item = toDynamoJourneyItem(updatedJourney);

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
            logLabel: JOURNEY_LOG_LABEL,
            storageErrorMessage: JOURNEY_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );
      } catch (err) {
        if (isConditionalFailure(err)) {
          const latest = await this.findById(id);
          if (!latest) {
            throw new NotFoundError(`Journey not found: ${id}`);
          }
          throw new ConflictError("Journey was modified concurrently; please retry");
        }
        throw err;
      }

      return fromDynamoJourneyItem(item);
    },

    async delete(id) {
      try {
        const result = await executeDynamoCommand(
          docClient,
          tableName,
          new DeleteCommand({
            TableName: tableName,
            Key: { PK: buildJourneyPk(id), SK: JOURNEY_SK },
            ConditionExpression: "attribute_exists(PK)",
            ReturnValues: "ALL_OLD",
          }),
          {
            logger,
            logLabel: JOURNEY_LOG_LABEL,
            storageErrorMessage: JOURNEY_STORAGE_ERROR,
            rethrowConditional: true,
          }
        );

        return result?.Attributes
          ? fromDynamoJourneyItem(result.Attributes)
          : { id };
      } catch (err) {
        if (isConditionalFailure(err)) {
          throw new NotFoundError(`Journey not found: ${id}`);
        }
        throw err;
      }
    },
  };
}

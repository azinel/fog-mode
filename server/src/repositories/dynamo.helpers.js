import { StorageError } from "../utils/errors.js";

/**
 * Verifies that a DynamoDBDocumentClient-compatible client and table name are provided.
 */
export function assertDynamoConfigured(docClient, tableName) {
  if (!docClient || typeof docClient.send !== "function" || !tableName) {
    throw new StorageError("DynamoDB client or table name is not configured");
  }
}

/**
 * Returns true if the error represents a DynamoDB conditional check or transaction condition failure.
 */
export function isConditionalFailure(err) {
  if (!err) {
    return false;
  }

  if (err.name === "ConditionalCheckFailedException") {
    return true;
  }

  if (err.name === "TransactionCanceledException") {
    if (!Array.isArray(err.CancellationReasons)) {
      return true;
    }
    return err.CancellationReasons.some(
      (reason) => reason?.Code === "ConditionalCheckFailed"
    );
  }

  return false;
}

/**
 * Executes a single AWS SDK v3 DynamoDB command with consistent error mapping.
 */
export async function executeDynamoCommand(
  docClient,
  tableName,
  command,
  { logger, logLabel, storageErrorMessage, rethrowConditional = false }
) {
  assertDynamoConfigured(docClient, tableName);

  const commandName = command?.constructor?.name || "UnknownCommand";
  try {
    return await docClient.send(command);
  } catch (err) {
    if (rethrowConditional && isConditionalFailure(err)) {
      throw err;
    }
    logger?.error(logLabel, { commandName, err });
    throw new StorageError(storageErrorMessage);
  }
}

/**
 * Executes a QueryCommand or ScanCommand across all pages using ExclusiveStartKey / LastEvaluatedKey.
 */
export async function paginateDynamoItems(
  docClient,
  tableName,
  CommandClass,
  input,
  { logger, logLabel, storageErrorMessage, shouldStop }
) {
  const items = [];
  let exclusiveStartKey;

  do {
    const command = new CommandClass({
      ...input,
      ...(exclusiveStartKey !== undefined
        ? { ExclusiveStartKey: exclusiveStartKey }
        : {}),
    });

    const result = await executeDynamoCommand(docClient, tableName, command, {
      logger,
      logLabel,
      storageErrorMessage,
    });

    if (Array.isArray(result?.Items) && result.Items.length > 0) {
      items.push(...result.Items);
    }

    if (typeof shouldStop === "function" && shouldStop(items)) {
      break;
    }

    exclusiveStartKey = result?.LastEvaluatedKey;
  } while (exclusiveStartKey !== undefined);

  return items;
}

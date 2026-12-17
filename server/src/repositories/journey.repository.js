import { createFileJourneyRepository } from "./fileJourney.repository.js";
import { createDynamoJourneyRepository } from "./dynamoJourney.repository.js";

/**
 * Selects the configured journey repository driver (local file persistence by default).
 */
export function createJourneyRepository({ config, logger, docClient } = {}) {
  if (config?.journeyStorageDriver === "dynamodb") {
    return createDynamoJourneyRepository({
      docClient,
      tableName: config.dynamoTableName,
      logger,
    });
  }

  return createFileJourneyRepository({
    filePath: config?.journeyStoragePath || "./data/journeys.json",
    logger,
  });
}

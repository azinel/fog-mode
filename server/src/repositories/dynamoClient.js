import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

/**
 * Initializes an AWS SDK v3 DynamoDBDocumentClient from validated configuration.
 */
export function createDynamoDocClient({ config } = {}) {
  const clientConfig = {};

  if (config?.awsRegion) {
    clientConfig.region = config.awsRegion;
  }
  if (config?.dynamodbEndpoint) {
    clientConfig.endpoint = config.dynamodbEndpoint;
  }

  const client = new DynamoDBClient(clientConfig);
  return DynamoDBDocumentClient.from(client, {
    marshallOptions: {
      removeUndefinedValues: true,
    },
  });
}

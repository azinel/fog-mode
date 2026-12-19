import { SNSClient } from "@aws-sdk/client-sns";

/**
 * Initializes an AWS SDK v3 SNSClient from validated configuration.
 */
export function createSnsClient({ config } = {}) {
  const clientConfig = {};

  if (config?.awsRegion) {
    clientConfig.region = config.awsRegion;
  }

  return new SNSClient(clientConfig);
}

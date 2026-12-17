/**
 * AWS SNS notification delivery adapter interface.
 * Does not require AWS credentials for local development unless actively invoked.
 */
export function createSnsNotificationAdapter({ snsClient, topicArn, logger } = {}) {
  return {
    name: "sns",

    async send(notification) {
      if (!snsClient || typeof snsClient.send !== "function") {
        const err = new Error("SNS client is not configured");
        err.code = "SNS_NOT_CONFIGURED";
        throw err;
      }

      if (!topicArn) {
        const err = new Error("SNS topic ARN is not configured");
        err.code = "SNS_TOPIC_MISSING";
        throw err;
      }

      const payload = {
        notificationId: notification.id,
        eventId: notification.eventId,
        type: notification.type,
        title: notification.title,
        message: notification.message,
        journeyId: notification.journeyId,
        firstTrainNumber: notification.firstTrainNumber,
        connectingTrainNumber: notification.connectingTrainNumber,
        interchangeStationCode: notification.interchangeStationCode,
        riskLevel: notification.riskLevel,
        reasons: notification.reasons,
        eventTimestamp: notification.eventTimestamp,
      };

      const response = await snsClient.send({
        type: "PublishCommand",
        input: {
          TopicArn: topicArn,
          Subject: `Fog Mode Alert: ${notification.title}`,
          Message: JSON.stringify(payload),
          MessageAttributes: {
            notificationType: {
              DataType: "String",
              StringValue: notification.type,
            },
            riskLevel: {
              DataType: "String",
              StringValue: notification.riskLevel,
            },
          },
        },
      });

      const deliveredAt = new Date().toISOString();
      const messageId = response?.MessageId || `sns-${notification.id}`;

      logger?.info("SNS notification published", {
        notificationId: notification.id,
        journeyId: notification.journeyId,
        type: notification.type,
        messageId,
      });

      return {
        provider: "sns",
        messageId,
        deliveredAt,
      };
    },
  };
}

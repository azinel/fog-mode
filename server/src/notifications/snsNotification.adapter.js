import { PublishCommand } from "@aws-sdk/client-sns";

function sanitizeSubject(title) {
  const raw = `Fog Mode Alert: ${title || "Connection status changed"}`;
  return raw.replace(/[\r\n]+/g, " ").trim().slice(0, 100);
}

/**
 * AWS SNS notification delivery adapter backed by AWS SDK v3 PublishCommand.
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

      const command = new PublishCommand({
        TopicArn: topicArn,
        Subject: sanitizeSubject(notification.title),
        Message: JSON.stringify(payload),
        MessageAttributes: {
          journeyId: {
            DataType: "String",
            StringValue: String(notification.journeyId),
          },
          notificationType: {
            DataType: "String",
            StringValue: String(notification.type),
          },
          riskLevel: {
            DataType: "String",
            StringValue: String(notification.riskLevel),
          },
        },
      });

      let response;
      try {
        response = await snsClient.send(command);
      } catch (err) {
        // Normalize AWS SDK v3 error names (e.g. ThrottlingException) into err.code
        // so notificationService records a safe, structured failure reason.
        if (err && !err.code) {
          err.code =
            typeof err.name === "string" && err.name !== "Error"
              ? err.name
              : "SNS_PUBLISH_FAILED";
        }
        throw err;
      }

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

import { createLocalNotificationAdapter } from "./localNotification.adapter.js";
import { createSnsNotificationAdapter } from "./snsNotification.adapter.js";

/**
 * Selects the configured notification delivery adapter.
 */
export function createNotificationAdapter({ config, logger, snsClient } = {}) {
  if (config?.notificationProvider === "sns") {
    return createSnsNotificationAdapter({
      snsClient,
      topicArn: config.snsTopicArn,
      logger,
    });
  }

  return createLocalNotificationAdapter({
    filePath: config?.localNotificationsPath || "./data/delivered-notifications.json",
    logger,
  });
}

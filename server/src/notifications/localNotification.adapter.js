import fs from "node:fs/promises";
import path from "node:path";

/**
 * Local development notification delivery adapter.
 * Persists delivered notifications to JSON without sending real SMS or email.
 */
export function createLocalNotificationAdapter({ filePath, logger } = {}) {
  const resolvedPath = path.resolve(
    filePath || "./data/delivered-notifications.json"
  );
  let writeQueue = Promise.resolve();

  function enqueue(operation) {
    const next = writeQueue.then(operation, operation);
    writeQueue = next.catch(() => {});
    return next;
  }

  async function readDeliveries() {
    let raw;
    try {
      raw = await fs.readFile(resolvedPath, "utf8");
    } catch (err) {
      if (err?.code === "ENOENT") {
        return [];
      }
      throw err;
    }

    if (!raw.trim()) {
      return [];
    }

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.items) ? parsed.items : [];
  }

  async function writeDeliveries(items) {
    const dir = path.dirname(resolvedPath);
    const tempPath = path.join(
      dir,
      `.${path.basename(resolvedPath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
        .toString(16)
        .slice(2)}`
    );

    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        tempPath,
        JSON.stringify({ version: 1, items }, null, 2),
        "utf8"
      );
      await fs.rename(tempPath, resolvedPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      throw err;
    }
  }

  return {
    name: "local",

    async send(notification) {
      return enqueue(async () => {
        const items = await readDeliveries();
        const existing = items.find(
          (entry) => entry.notificationId === notification.id
        );

        if (existing) {
          return {
            provider: "local",
            messageId: existing.messageId,
            deliveredAt: existing.deliveredAt,
          };
        }

        const deliveredAt = new Date().toISOString();
        const messageId = `local-${notification.id}`;

        items.push({
          messageId,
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
          deliveredAt,
        });

        await writeDeliveries(items);

        logger?.info("Local notification persisted", {
          notificationId: notification.id,
          journeyId: notification.journeyId,
          type: notification.type,
          messageId,
        });

        return {
          provider: "local",
          messageId,
          deliveredAt,
        };
      });
    },
  };
}

import crypto from "node:crypto";
import { ConflictError, NotFoundError } from "../utils/errors.js";

function delay(ms) {
  if (!ms || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Deterministically maps a monitoring transition event ID to a UUIDv4-formatted notification ID.
 */
export function deriveNotificationId(eventId) {
  const hash = crypto
    .createHash("sha256")
    .update(`fog-mode:notification:${String(eventId)}`)
    .digest();

  // Set RFC 4122 version 4 and variant bits for valid UUID formatting
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;

  const hex = hash.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Maps a persisted risk transition event to one of the four supported notification types.
 * Returns null when the risk state did not change.
 */
export function classifyNotificationType(transitionEvent) {
  const previousRisk = transitionEvent?.previousRisk;
  const newRisk = transitionEvent?.newRisk;
  const direction = transitionEvent?.direction;

  if (!previousRisk || !newRisk || previousRisk === newRisk) {
    return null;
  }

  if (newRisk === "MISSED") {
    return {
      type: "CONNECTION_MISSED",
      title: "Connection missed",
    };
  }

  if (
    direction === "IMPROVEMENT" ||
    newRisk === "SAFE" ||
    (previousRisk === "MISSED" && newRisk === "AT_RISK")
  ) {
    return {
      type: "CONNECTION_RISK_IMPROVED",
      title: "Connection risk improved",
    };
  }

  if (newRisk === "AT_RISK") {
    return {
      type: "CONNECTION_AT_RISK",
      title: "Connection at risk",
    };
  }

  return {
    type: "MONITORING_DATA_UNAVAILABLE",
    title: "Monitoring data unavailable",
  };
}

function toSafeErrorSummary(err) {
  if (err?.code && typeof err.code === "string") {
    return `Delivery failed (${err.code})`;
  }
  return "Delivery failed";
}

function buildMessage({ title, journey, transitionEvent }) {
  const primaryReason =
    Array.isArray(transitionEvent.reasons) && transitionEvent.reasons.length > 0
      ? transitionEvent.reasons[0]
      : "Connection risk status changed";

  return `${title}: Train ${journey.firstTrainNumber} -> ${journey.connectingTrainNumber} at ${journey.interchangeStationCode} (${transitionEvent.previousRisk} -> ${transitionEvent.newRisk}). ${primaryReason}`;
}

/**
 * Provider-independent notification service with deterministic deduplication
 * and bounded delivery retries.
 */
export function createNotificationService({
  notificationRepository,
  monitoringEventRepository,
  journeyRepository,
  deliveryAdapter,
  logger,
  maxRetries = 2,
  retryDelayMs = 50,
}) {
  async function deliverWithRetries(initialNotification) {
    let current = initialNotification;
    const totalAttemptsAllowed = 1 + maxRetries;
    let attemptInRun = 0;

    while (attemptInRun < totalAttemptsAllowed) {
      attemptInRun += 1;
      const nextAttemptCount = (current.attemptCount || 0) + 1;

      try {
        const receipt = await deliveryAdapter.send(current);
        const now = new Date().toISOString();

        current = await notificationRepository.update(
          current.id,
          {
            status: "SENT",
            attemptCount: nextAttemptCount,
            lastError: null,
            deliveryReceipt: receipt,
            sentAt: receipt?.deliveredAt || now,
            updatedAt: now,
          },
          current.version !== undefined
            ? { expectedVersion: current.version }
            : undefined
        );

        return current;
      } catch (err) {
        const safeError = toSafeErrorSummary(err);
        const isFinalAttempt = attemptInRun >= totalAttemptsAllowed;
        const now = new Date().toISOString();

        logger?.[isFinalAttempt ? "error" : "warn"](
          "Notification delivery attempt failed",
          {
            notificationId: current.id,
            journeyId: current.journeyId,
            eventId: current.eventId,
            attemptInRun,
            totalAttemptsAllowed,
            errorCode: err?.code || "DELIVERY_ERROR",
            err,
          }
        );

        current = await notificationRepository.update(
          current.id,
          {
            status: isFinalAttempt ? "FAILED" : "PENDING",
            attemptCount: nextAttemptCount,
            lastError: safeError,
            updatedAt: now,
          },
          current.version !== undefined
            ? { expectedVersion: current.version }
            : undefined
        );

        if (!isFinalAttempt) {
          await delay(retryDelayMs);
        }
      }
    }

    return current;
  }

  async function notifyForTransitionEvent(transitionEvent, providedJourney = null) {
    const classification = classifyNotificationType(transitionEvent);
    if (!classification) {
      return {
        skipped: true,
        reason: "UNCHANGED_RISK",
        notification: null,
      };
    }

    const journey =
      providedJourney ||
      (await journeyRepository.findById(transitionEvent.journeyId));

    if (!journey) {
      throw new NotFoundError(
        `Journey not found for transition event: ${transitionEvent.journeyId}`
      );
    }

    const now = new Date().toISOString();
    const notificationId = deriveNotificationId(transitionEvent.id);
    const dedupeKey = transitionEvent.eventKey || transitionEvent.id;
    const reasons = Array.isArray(transitionEvent.reasons)
      ? transitionEvent.reasons
      : [];

    const candidate = {
      id: notificationId,
      eventId: transitionEvent.id,
      dedupeKey,
      type: classification.type,
      title: classification.title,
      message: buildMessage({
        title: classification.title,
        journey,
        transitionEvent,
      }),
      journeyId: journey.id,
      firstTrainNumber: journey.firstTrainNumber,
      connectingTrainNumber: journey.connectingTrainNumber,
      interchangeStationCode: journey.interchangeStationCode,
      journeyDate: journey.journeyDate,
      previousRisk: transitionEvent.previousRisk,
      riskLevel: transitionEvent.newRisk,
      reasons,
      eventTimestamp: transitionEvent.detectedAt,
      status: "PENDING",
      attemptCount: 0,
      maxRetries,
      lastError: null,
      deliveryReceipt: null,
      createdAt: now,
      updatedAt: now,
      sentAt: null,
    };

    const creation = await notificationRepository.createIfNotExists(candidate);
    if (!creation.created) {
      logger?.info("Duplicate notification suppressed", {
        notificationId: creation.notification?.id || notificationId,
        eventId: transitionEvent.id,
        journeyId: journey.id,
      });
      return {
        skipped: false,
        duplicate: true,
        notification: creation.notification,
      };
    }

    const delivered = await deliverWithRetries(creation.notification);
    return {
      skipped: false,
      duplicate: false,
      notification: delivered,
    };
  }

  return {
    notifyForTransitionEvent,

    async syncFromPersistedEvents() {
      if (!monitoringEventRepository) {
        return [];
      }
      const events = await monitoringEventRepository.findAll();
      const results = [];
      // Process oldest-first so notifications are created in chronological order
      for (const event of [...events].reverse()) {
        const result = await notifyForTransitionEvent(event);
        results.push(result);
      }
      return results;
    },

    async listNotifications(filters = {}) {
      return notificationRepository.findAll(filters);
    },

    async getNotificationById(id) {
      const notification = await notificationRepository.findById(id);
      if (!notification) {
        throw new NotFoundError(`Notification not found: ${id}`);
      }
      return notification;
    },

    async retryNotification(id) {
      const existing = await notificationRepository.findById(id);
      if (!existing) {
        throw new NotFoundError(`Notification not found: ${id}`);
      }

      if (existing.status === "SENT") {
        throw new ConflictError("Notification has already been sent", {
          notificationId: existing.id,
        });
      }

      const reset = await notificationRepository.update(
        existing.id,
        {
          status: "PENDING",
          lastError: null,
          updatedAt: new Date().toISOString(),
        },
        existing.version !== undefined
          ? { expectedVersion: existing.version }
          : undefined
      );

      return deliverWithRetries(reset);
    },
  };
}

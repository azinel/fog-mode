import crypto from "node:crypto";

/**
 * Classifies a change between two non-null risk states.
 */
export function classifyRiskTransition(previousRisk, newRisk) {
  if (!previousRisk || !newRisk || previousRisk === newRisk) {
    return null;
  }

  if (newRisk === "SAFE") {
    return "IMPROVEMENT";
  }

  if (previousRisk === "MISSED" && newRisk === "AT_RISK") {
    return "IMPROVEMENT";
  }

  if (newRisk === "UNKNOWN") {
    return "UNCERTAINTY";
  }

  return "DETERIORATION";
}

function createCycleRailcoreCache(railcoreService) {
  if (!railcoreService) {
    return null;
  }

  const trainLivePromises = new Map();
  const stationLivePromises = new Map();

  return {
    getTrainLive(trainNumber) {
      if (!trainLivePromises.has(trainNumber)) {
        trainLivePromises.set(
          trainNumber,
          Promise.resolve().then(() => railcoreService.getTrainLive(trainNumber))
        );
      }
      return trainLivePromises.get(trainNumber);
    },
    getStationLive(stationCode) {
      const normalized = String(stationCode).toUpperCase();
      if (!stationLivePromises.has(normalized)) {
        stationLivePromises.set(
          normalized,
          Promise.resolve().then(() => railcoreService.getStationLive(normalized))
        );
      }
      return stationLivePromises.get(normalized);
    },
  };
}

async function runWithTimeout(promise, timeoutMs, timeoutMessage) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(timeoutMessage);
      err.code = "MONITORING_TIMEOUT";
      reject(err);
    }, timeoutMs);
    timerId.unref?.();
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Automated journey monitoring service.
 * Independent of any scheduler so it can be triggered by local timers,
 * manual HTTP triggers, or AWS EventBridge + Lambda handlers.
 */
export function createMonitoringService({
  journeyRepository,
  monitoringEventRepository,
  monitoringLockRepository = null,
  journeyService,
  railcoreService,
  notificationService = null,
  logger,
  cycleTimeoutMs = 30000,
  dedupeWindowMs = 0,
  lockTtlMs = Math.max(cycleTimeoutMs + 15000, 60000),
}) {
  let isCycleRunning = false;
  let lastCycleSummary = null;

  function shouldSkipByDedupeWindow(journey, nowMs, force) {
    if (force || dedupeWindowMs <= 0 || !journey.lastCheckedAt) {
      return false;
    }
    const lastCheckedMs = new Date(journey.lastCheckedAt).getTime();
    if (Number.isNaN(lastCheckedMs)) {
      return false;
    }
    return nowMs - lastCheckedMs < dedupeWindowMs;
  }

  return {
    isRunning() {
      return isCycleRunning;
    },

    getLastCycleSummary() {
      return lastCycleSummary;
    },

    async listEvents({ journeyId, limit } = {}) {
      return monitoringEventRepository.findAll({ journeyId, limit });
    },

    async runMonitoringCycle({ trigger = "manual", force = false } = {}) {
      const startedAt = new Date().toISOString();
      const startMs = Date.now();
      const cycleId = crypto.randomUUID();

      if (isCycleRunning) {
        logger?.warn("Monitoring cycle skipped because another cycle is active", {
          cycleId,
          trigger,
        });
        return {
          cycleId,
          status: "SKIPPED",
          reason: "MONITORING_CYCLE_IN_PROGRESS",
          trigger,
          startedAt,
        };
      }

      isCycleRunning = true;
      let lockAcquired = false;
      const deadlineMs = startMs + cycleTimeoutMs;
      const cycleRailcoreClient = createCycleRailcoreCache(railcoreService);

      const results = [];
      const transitions = [];
      let checkedCount = 0;
      let failedCount = 0;
      let skippedCount = 0;

      try {
        if (monitoringLockRepository) {
          const lockResult = await runWithTimeout(
            monitoringLockRepository.acquire({
              ownerId: cycleId,
              trigger,
              ttlMs: lockTtlMs,
            }),
            Math.min(cycleTimeoutMs, 10000),
            "Timed out acquiring monitoring cycle lock"
          );

          if (!lockResult?.acquired) {
            logger?.warn(
              "Monitoring cycle skipped because distributed lock is held by another execution",
              {
                cycleId,
                trigger,
              }
            );
            return {
              cycleId,
              status: "SKIPPED",
              reason: "MONITORING_CYCLE_IN_PROGRESS",
              trigger,
              startedAt,
            };
          }

          lockAcquired = true;
        }

        logger?.info("Monitoring cycle started", {
          cycleId,
          trigger,
          cycleTimeoutMs,
        });

        const activeJourneys = await runWithTimeout(
          journeyRepository.findAll({ monitoringStatus: "ACTIVE" }),
          cycleTimeoutMs,
          "Timed out loading active journeys"
        );

        const seenJourneyIds = new Set();

        for (const journey of activeJourneys) {
          if (seenJourneyIds.has(journey.id)) {
            skippedCount += 1;
            results.push({
              journeyId: journey.id,
              status: "SKIPPED",
              reason: "DUPLICATE_IN_CYCLE",
            });
            continue;
          }
          seenJourneyIds.add(journey.id);

          const remainingMs = deadlineMs - Date.now();
          if (remainingMs <= 0) {
            skippedCount += 1;
            logger?.warn("Monitoring cycle timeout reached; skipping remaining journeys", {
              cycleId,
              journeyId: journey.id,
            });
            results.push({
              journeyId: journey.id,
              status: "SKIPPED",
              reason: "CYCLE_TIMEOUT",
            });
            continue;
          }

          if (shouldSkipByDedupeWindow(journey, Date.now(), force)) {
            skippedCount += 1;
            results.push({
              journeyId: journey.id,
              status: "SKIPPED",
              reason: "RECENTLY_CHECKED",
            });
            continue;
          }

          try {
            const assessment = await runWithTimeout(
              journeyService.assessJourneyRisk(journey, {
                railcoreClient: cycleRailcoreClient,
                throwOnUpstreamError: true,
              }),
              remainingMs,
              `Monitoring check timed out for journey ${journey.id}`
            );

            const checkedAt = new Date().toISOString();
            const previousRisk = journey.latestRisk ?? null;
            const newRisk = assessment.risk;
            const direction = classifyRiskTransition(previousRisk, newRisk);

            let recordedTransition = null;
            if (direction) {
              const eventKey = `${journey.id}:${journey.lastTransitionAt || "baseline"}:${previousRisk}->${newRisk}`;
              const transitionRecord = await monitoringEventRepository.recordTransition({
                id: crypto.randomUUID(),
                journeyId: journey.id,
                cycleId,
                previousRisk,
                newRisk,
                direction,
                eventKey,
                reasons: assessment.reasons,
                assessment,
                detectedAt: checkedAt,
              });

              if (transitionRecord.recorded) {
                recordedTransition = transitionRecord.event;
                transitions.push(recordedTransition);
                logger?.info("Journey risk transition detected", {
                  cycleId,
                  journeyId: journey.id,
                  previousRisk,
                  newRisk,
                  direction,
                });
              }
            }

            await journeyRepository.update(
              journey.id,
              {
                latestRisk: newRisk,
                latestRiskAssessment: assessment,
                lastCheckedAt: checkedAt,
                lastCheckStatus: "SUCCEEDED",
                lastCheckError: null,
                ...(recordedTransition ? { lastTransitionAt: checkedAt } : {}),
              },
              journey.version !== undefined
                ? { expectedVersion: journey.version }
                : undefined
            );

            if (recordedTransition && notificationService) {
              try {
                await notificationService.notifyForTransitionEvent(
                  recordedTransition,
                  journey
                );
              } catch (notifyErr) {
                logger?.error("Failed to dispatch transition notification", {
                  cycleId,
                  journeyId: journey.id,
                  eventId: recordedTransition.id,
                  err: notifyErr,
                });
              }
            }

            checkedCount += 1;
            results.push({
              journeyId: journey.id,
              status: "SUCCEEDED",
              previousRisk,
              newRisk,
              transitioned: Boolean(recordedTransition),
            });
          } catch (err) {
            const errorCode = err?.code || "MONITORING_CHECK_FAILED";
            const checkedAt = new Date().toISOString();

            logger?.error("Monitoring check failed for journey", {
              cycleId,
              journeyId: journey.id,
              firstTrainNumber: journey.firstTrainNumber,
              connectingTrainNumber: journey.connectingTrainNumber,
              interchangeStationCode: journey.interchangeStationCode,
              errorCode,
              err,
            });

            await journeyRepository
              .update(journey.id, {
                lastCheckedAt: checkedAt,
                lastCheckStatus: "FAILED",
                lastCheckError: errorCode,
              })
              .catch((updateErr) => {
                logger?.error("Failed to persist journey check failure metadata", {
                  cycleId,
                  journeyId: journey.id,
                  err: updateErr,
                });
              });

            failedCount += 1;
            results.push({
              journeyId: journey.id,
              status: "FAILED",
              errorCode,
            });
          }
        }

        const finishedAt = new Date().toISOString();
        const durationMs = Date.now() - startMs;
        const summary = {
          cycleId,
          status: "COMPLETED",
          trigger,
          startedAt,
          finishedAt,
          durationMs,
          totalActive: activeJourneys.length,
          checkedCount,
          failedCount,
          skippedCount,
          transitionCount: transitions.length,
          transitions,
          results,
        };

        lastCycleSummary = summary;
        logger?.info("Monitoring cycle completed", {
          cycleId,
          trigger,
          durationMs,
          totalActive: activeJourneys.length,
          checkedCount,
          failedCount,
          skippedCount,
          transitionCount: transitions.length,
        });

        return summary;
      } finally {
        if (lockAcquired && monitoringLockRepository) {
          await monitoringLockRepository
            .release({ ownerId: cycleId })
            .catch((releaseErr) => {
              logger?.error("Failed to release distributed monitoring lock", {
                cycleId,
                trigger,
                err: releaseErr,
              });
            });
        }
        isCycleRunning = false;
      }
    },
  };
}

import { asyncHandler } from "../utils/asyncHandler.js";
import { ConflictError } from "../utils/errors.js";

export function createMonitoringController({
  monitoringService,
  monitoringScheduler,
  config,
}) {
  return {
    runCycle: asyncHandler(async (req, res) => {
      const force = Boolean(req.validated?.body?.force);
      const result = await monitoringService.runMonitoringCycle({
        trigger: "manual",
        force,
      });

      if (result.status === "SKIPPED") {
        throw new ConflictError("A monitoring cycle is already in progress", {
          cycleId: result.cycleId,
        });
      }

      res.status(200).json({ data: result });
    }),

    getStatus(req, res) {
      res.status(200).json({
        data: {
          enabled: config.monitoringEnabled,
          schedulerMode: config.monitoringSchedulerMode,
          intervalMs: config.monitoringIntervalMs,
          cycleTimeoutMs: config.monitoringCycleTimeoutMs,
          dedupeWindowMs: config.monitoringDedupeWindowMs,
          cycleInProgress: monitoringService.isRunning(),
          ...(monitoringScheduler
            ? monitoringScheduler.getStatus()
            : { schedulerRunning: false }),
          lastCycleSummary: monitoringService.getLastCycleSummary(),
        },
      });
    },

    listEvents: asyncHandler(async (req, res) => {
      const { journeyId, limit } = req.validated.query;
      const events = await monitoringService.listEvents({ journeyId, limit });
      res.status(200).json({ data: events });
    }),
  };
}

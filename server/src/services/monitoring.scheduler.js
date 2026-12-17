/**
 * Local Node.js timer scheduler for periodic monitoring cycles.
 * Kept separate from monitoring business logic so AWS EventBridge + Lambda
 * can invoke monitoringService.runMonitoringCycle() directly later.
 */
export function createMonitoringScheduler({
  monitoringService,
  intervalMs = 60000,
  logger,
} = {}) {
  let running = false;
  let timerId = null;

  function scheduleNext() {
    if (!running) {
      return;
    }

    timerId = setTimeout(async () => {
      timerId = null;
      if (!running) {
        return;
      }

      try {
        await monitoringService.runMonitoringCycle({ trigger: "scheduler" });
      } catch (err) {
        logger?.error("Unexpected error in monitoring scheduler tick", { err });
      } finally {
        scheduleNext();
      }
    }, intervalMs);

    timerId.unref?.();
  }

  return {
    start() {
      if (running) {
        return false;
      }
      running = true;
      logger?.info("Monitoring scheduler started", { intervalMs });
      scheduleNext();
      return true;
    },

    stop() {
      if (!running) {
        return false;
      }
      running = false;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      logger?.info("Monitoring scheduler stopped");
      return true;
    },

    isRunning() {
      return running;
    },

    getStatus() {
      return {
        schedulerRunning: running,
        intervalMs,
      };
    },
  };
}

/**
 * Creates the health service reporting basic service readiness without secrets.
 */
export function createHealthService({ config, startedAt = Date.now() }) {
  return {
    getHealthStatus() {
      return {
        status: "ok",
        service: "fog-mode-server",
        environment: config.nodeEnv,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      };
    },
  };
}

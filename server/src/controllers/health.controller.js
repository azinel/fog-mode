export function createHealthController(healthService) {
  return {
    getHealth(req, res) {
      const status = healthService.getHealthStatus();
      res.status(200).json(status);
    },
  };
}

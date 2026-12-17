export function createConnectionsController(connectionRiskService) {
  return {
    assessRisk(req, res) {
      const payload = req.validated?.body ?? req.body;
      const result = connectionRiskService.evaluateConnectionRisk(payload);
      res.status(200).json({ data: result });
    },
  };
}

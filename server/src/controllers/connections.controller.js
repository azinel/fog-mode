export function createConnectionsController(connectionRiskService) {
  return {
    assessRisk(req, res) {
      const result = connectionRiskService.calculateConnectionRisk(
        req.validated.body
      );
      res.status(200).json({ data: result });
    },
  };
}

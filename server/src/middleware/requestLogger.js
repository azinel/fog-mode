import crypto from "node:crypto";

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

/**
 * Assigns a correlation request ID and logs structured request completion metadata.
 * Logs req.path (without query string) to avoid leaking query parameters.
 */
export function createRequestLogger(logger) {
  return function requestLogger(req, res, next) {
    const incomingId = req.get("x-request-id");
    const requestId =
      incomingId && SAFE_REQUEST_ID_REGEX.test(incomingId)
        ? incomingId
        : crypto.randomUUID();

    req.id = requestId;
    res.setHeader("X-Request-Id", requestId);

    const requestPath = req.path;
    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const statusCode = res.statusCode;
      const level = statusCode >= 500 ? "error" : statusCode >= 400 ? "warn" : "info";

      logger[level]("HTTP request completed", {
        requestId,
        method: req.method,
        path: requestPath,
        statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: req.ip,
      });
    });

    next();
  };
}

import { AppError, NotFoundError } from "../utils/errors.js";

/**
 * Handles unmatched routes with a structured 404 error.
 */
export function notFoundHandler(req, res, next) {
  next(new NotFoundError(`Route not found: ${req.method} ${req.path}`));
}

/**
 * Centralized Express error handler.
 * Never leaks stack traces, config, or secret values in HTTP responses.
 */
export function createErrorHandler(logger) {
  return function errorHandler(err, req, res, next) {
    if (res.headersSent) {
      return next(err);
    }

    const requestId = req.id;

    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      logger.warn("Malformed JSON request body", { requestId, path: req.path });
      return res.status(400).json({
        error: {
          code: "INVALID_JSON",
          message: "Malformed JSON request body",
          requestId,
        },
      });
    }

    if (err?.type === "entity.too.large") {
      logger.warn("Request payload too large", { requestId, path: req.path });
      return res.status(413).json({
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: "Request payload exceeds allowed limit",
          requestId,
        },
      });
    }

    if (err instanceof AppError) {
      const logLevel = err.statusCode >= 500 ? "error" : "warn";
      logger[logLevel]("Request failed", {
        requestId,
        path: req.path,
        statusCode: err.statusCode,
        code: err.code,
        err: err.statusCode >= 500 ? err : undefined,
      });

      if (err.retryAfterSeconds) {
        res.setHeader("Retry-After", String(err.retryAfterSeconds));
      }

      return res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
    }

    logger.error("Unhandled error", {
      requestId,
      path: req.path,
      err,
    });

    return res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        requestId,
      },
    });
  };
}

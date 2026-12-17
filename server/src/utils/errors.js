/**
 * Base operational error for predictable HTTP error responses.
 */
export class AppError extends Error {
  constructor(
    message,
    { statusCode = 500, code = "INTERNAL_ERROR", details = undefined, isOperational = true } = {}
  ) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message = "Request validation failed", details = []) {
    super(message, {
      statusCode: 400,
      code: "VALIDATION_ERROR",
      details,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, {
      statusCode: 404,
      code: "NOT_FOUND",
    });
  }
}

export class UpstreamError extends AppError {
  constructor(message = "Upstream service error", statusCode = 502, code = "UPSTREAM_ERROR") {
    super(message, {
      statusCode,
      code,
    });
  }
}

export class UpstreamRateLimitError extends UpstreamError {
  constructor(
    message = "RailCore upstream rate limit exceeded",
    retryAfterSeconds = null
  ) {
    super(message, 429, "UPSTREAM_RATE_LIMITED");
    if (Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0) {
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable", code = "SERVICE_UNAVAILABLE") {
    super(message, {
      statusCode: 503,
      code,
    });
  }
}

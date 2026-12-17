import cors from "cors";
import helmet from "helmet";

/**
 * Configures baseline HTTP security headers and CORS policy.
 */
export function createSecurityMiddleware(config) {
  const helmetMiddleware = helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "same-site" },
  });

  const corsMiddleware = cors({
    origin: config.corsOrigin,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id"],
    maxAge: 600,
  });

  function noStoreApiHeaders(req, res, next) {
    res.setHeader("Cache-Control", "no-store");
    next();
  }

  return [helmetMiddleware, corsMiddleware, noStoreApiHeaders];
}

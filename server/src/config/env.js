import dotenv from "dotenv";

const VALID_NODE_ENVS = new Set(["development", "test", "production"]);
const VALID_LOG_LEVELS = new Set(["error", "warn", "info", "debug", "silent"]);
const VALID_STORAGE_DRIVERS = new Set(["file", "dynamodb"]);
const VALID_NOTIFICATION_PROVIDERS = new Set(["local", "sns"]);
const VALID_MONITORING_SCHEDULER_MODES = new Set(["local", "external"]);
const BODY_LIMIT_REGEX = /^\d+(b|kb|mb)$/i;
const AWS_REGION_REGEX = /^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/;
const DYNAMODB_TABLE_NAME_REGEX = /^[a-zA-Z0-9_.-]{3,255}$/;
const SNS_TOPIC_ARN_REGEX =
  /^arn:aws(?:-[a-z]+)*:sns:[a-z]{2}(?:-[a-z0-9]+)+-\d+:\d{12}:[a-zA-Z0-9._-]+(?:\.fifo)?$/;

/**
 * Error thrown when centralized environment configuration fails validation.
 * Never includes raw secret values in its message.
 */
export class ConfigError extends Error {
  constructor(message, issues = []) {
    super(message);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

function parsePort(rawValue, issues) {
  if (rawValue === undefined || rawValue === "") {
    return 3000;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    issues.push("PORT must be an integer between 1 and 65535");
    return null;
  }

  return parsed;
}

function parsePositiveInt(rawValue, defaultValue, fieldName, min, max, issues) {
  if (rawValue === undefined || rawValue === "") {
    return defaultValue;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${fieldName} must be an integer between ${min} and ${max}`);
    return null;
  }

  return parsed;
}

function parseBaseUrl(rawValue, issues) {
  const value =
    rawValue === undefined || rawValue === ""
      ? "https://ir.railcore.tech/v1"
      : rawValue.trim();

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      issues.push("RAILCORE_BASE_URL must use http or https protocol");
      return null;
    }
    return value.replace(/\/+$/, "");
  } catch {
    issues.push("RAILCORE_BASE_URL must be a valid URL");
    return null;
  }
}

function parseCorsOrigin(rawValue, nodeEnv) {
  if (rawValue === undefined || rawValue.trim() === "") {
    return nodeEnv === "production" ? false : "*";
  }

  const trimmed = rawValue.trim();
  if (trimmed === "*") {
    return "*";
  }

  if (trimmed.toLowerCase() === "false") {
    return false;
  }

  const origins = trimmed
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return origins.length === 1 ? origins[0] : origins;
}

/**
 * Loads and validates environment configuration.
 *
 * @param {Record<string, string | undefined>} [envSource=process.env]
 * @param {{ loadDotenv?: boolean, requireRailcoreKey?: boolean }} [options]
 */
export function loadConfig(envSource = process.env, options = {}) {
  const { loadDotenv = envSource === process.env, requireRailcoreKey } = options;

  if (loadDotenv) {
    dotenv.config({ quiet: true });
  }

  const issues = [];

  const nodeEnv = (envSource.NODE_ENV || "development").trim();
  if (!VALID_NODE_ENVS.has(nodeEnv)) {
    issues.push(
      `NODE_ENV must be one of: ${Array.from(VALID_NODE_ENVS).join(", ")}`
    );
  }

  const port = parsePort(envSource.PORT, issues);

  const host = (envSource.HOST || "0.0.0.0").trim();
  if (!host) {
    issues.push("HOST must be a non-empty string");
  }

  const defaultLogLevel = nodeEnv === "test" ? "silent" : "info";
  const logLevel = (envSource.LOG_LEVEL || defaultLogLevel).trim().toLowerCase();
  if (!VALID_LOG_LEVELS.has(logLevel)) {
    issues.push(
      `LOG_LEVEL must be one of: ${Array.from(VALID_LOG_LEVELS).join(", ")}`
    );
  }

  const jsonBodyLimit = (envSource.JSON_BODY_LIMIT || "100kb").trim();
  if (!BODY_LIMIT_REGEX.test(jsonBodyLimit)) {
    issues.push("JSON_BODY_LIMIT must match format like 100kb or 1mb");
  }

  const railcoreBaseUrl = parseBaseUrl(envSource.RAILCORE_BASE_URL, issues);
  const railcoreTimeoutMs = parsePositiveInt(
    envSource.RAILCORE_TIMEOUT_MS,
    10000,
    "RAILCORE_TIMEOUT_MS",
    100,
    60000,
    issues
  );

  const shouldRequireKey =
    requireRailcoreKey !== undefined ? requireRailcoreKey : nodeEnv !== "test";
  const railcoreKey =
    typeof envSource.RAILCORE_KEY === "string" ? envSource.RAILCORE_KEY.trim() : "";

  if (shouldRequireKey && !railcoreKey) {
    issues.push("RAILCORE_KEY is required and must be a non-empty string");
  }

  const journeyStorageDriver = (
    envSource.JOURNEY_STORAGE_DRIVER || "file"
  )
    .trim()
    .toLowerCase();
  if (!VALID_STORAGE_DRIVERS.has(journeyStorageDriver)) {
    issues.push(
      `JOURNEY_STORAGE_DRIVER must be one of: ${Array.from(VALID_STORAGE_DRIVERS).join(", ")}`
    );
  }

  const journeyStoragePath = (
    envSource.JOURNEY_STORAGE_PATH || "./data/journeys.json"
  ).trim();
  if (!journeyStoragePath) {
    issues.push("JOURNEY_STORAGE_PATH must be a non-empty string");
  }

  const awsRegion = (envSource.AWS_REGION || "").trim();
  if (journeyStorageDriver === "dynamodb" && !awsRegion) {
    issues.push(
      "AWS_REGION is required when JOURNEY_STORAGE_DRIVER is dynamodb"
    );
  } else if (awsRegion && !AWS_REGION_REGEX.test(awsRegion)) {
    issues.push("AWS_REGION must be a valid AWS region identifier (e.g. ap-south-1)");
  }

  const dynamoTableName = (envSource.DYNAMODB_TABLE_NAME || "").trim();
  if (journeyStorageDriver === "dynamodb" && !dynamoTableName) {
    issues.push(
      "DYNAMODB_TABLE_NAME is required when JOURNEY_STORAGE_DRIVER is dynamodb"
    );
  } else if (dynamoTableName && !DYNAMODB_TABLE_NAME_REGEX.test(dynamoTableName)) {
    issues.push(
      "DYNAMODB_TABLE_NAME must be 3-255 characters matching [a-zA-Z0-9_.-]"
    );
  }

  let dynamodbEndpoint = (envSource.DYNAMODB_ENDPOINT || "").trim();
  if (dynamodbEndpoint) {
    try {
      const parsedEndpoint = new URL(dynamodbEndpoint);
      if (
        parsedEndpoint.protocol !== "http:" &&
        parsedEndpoint.protocol !== "https:"
      ) {
        issues.push("DYNAMODB_ENDPOINT must use http or https protocol");
        dynamodbEndpoint = "";
      }
    } catch {
      issues.push("DYNAMODB_ENDPOINT must be a valid URL");
      dynamodbEndpoint = "";
    }
  }

  const monitoringEnabledRaw = (envSource.MONITORING_ENABLED || "false")
    .trim()
    .toLowerCase();
  if (monitoringEnabledRaw !== "true" && monitoringEnabledRaw !== "false") {
    issues.push("MONITORING_ENABLED must be true or false");
  }
  const monitoringEnabled = monitoringEnabledRaw === "true";

  const monitoringSchedulerMode = (
    envSource.MONITORING_SCHEDULER_MODE ||
    (nodeEnv === "production" ? "external" : "local")
  )
    .trim()
    .toLowerCase();
  if (!VALID_MONITORING_SCHEDULER_MODES.has(monitoringSchedulerMode)) {
    issues.push(
      `MONITORING_SCHEDULER_MODE must be one of: ${Array.from(
        VALID_MONITORING_SCHEDULER_MODES
      ).join(", ")}`
    );
  }

  const monitoringIntervalMs = parsePositiveInt(
    envSource.MONITORING_INTERVAL_MS,
    60000,
    "MONITORING_INTERVAL_MS",
    1000,
    86400000,
    issues
  );

  const monitoringCycleTimeoutMs = parsePositiveInt(
    envSource.MONITORING_CYCLE_TIMEOUT_MS,
    30000,
    "MONITORING_CYCLE_TIMEOUT_MS",
    500,
    300000,
    issues
  );

  const monitoringDedupeWindowMs = parsePositiveInt(
    envSource.MONITORING_DEDUPE_WINDOW_MS,
    0,
    "MONITORING_DEDUPE_WINDOW_MS",
    0,
    3600000,
    issues
  );

  const monitoringLockTtlMs = parsePositiveInt(
    envSource.MONITORING_LOCK_TTL_MS,
    Math.max((monitoringCycleTimeoutMs || 30000) + 15000, 60000),
    "MONITORING_LOCK_TTL_MS",
    1000,
    3600000,
    issues
  );

  const monitoringEventsPath = (
    envSource.MONITORING_EVENTS_PATH || "./data/monitoring-events.json"
  ).trim();
  if (!monitoringEventsPath) {
    issues.push("MONITORING_EVENTS_PATH must be a non-empty string");
  }

  const notificationProvider = (
    envSource.NOTIFICATION_PROVIDER || "local"
  )
    .trim()
    .toLowerCase();
  if (!VALID_NOTIFICATION_PROVIDERS.has(notificationProvider)) {
    issues.push(
      `NOTIFICATION_PROVIDER must be one of: ${Array.from(
        VALID_NOTIFICATION_PROVIDERS
      ).join(", ")}`
    );
  }

  const notificationsStoragePath = (
    envSource.NOTIFICATIONS_STORAGE_PATH || "./data/notifications.json"
  ).trim();
  if (!notificationsStoragePath) {
    issues.push("NOTIFICATIONS_STORAGE_PATH must be a non-empty string");
  }

  const localNotificationsPath = (
    envSource.LOCAL_NOTIFICATIONS_PATH || "./data/delivered-notifications.json"
  ).trim();
  if (!localNotificationsPath) {
    issues.push("LOCAL_NOTIFICATIONS_PATH must be a non-empty string");
  }

  const notificationMaxRetries = parsePositiveInt(
    envSource.NOTIFICATION_MAX_RETRIES,
    2,
    "NOTIFICATION_MAX_RETRIES",
    0,
    5,
    issues
  );

  const notificationRetryDelayMs = parsePositiveInt(
    envSource.NOTIFICATION_RETRY_DELAY_MS,
    50,
    "NOTIFICATION_RETRY_DELAY_MS",
    0,
    10000,
    issues
  );

  const snsTopicArn = (envSource.SNS_TOPIC_ARN || "").trim();
  if (notificationProvider === "sns") {
    if (!snsTopicArn) {
      issues.push(
        "SNS_TOPIC_ARN is required when NOTIFICATION_PROVIDER is sns"
      );
    } else if (!SNS_TOPIC_ARN_REGEX.test(snsTopicArn)) {
      issues.push(
        "SNS_TOPIC_ARN must be a valid Amazon SNS topic ARN (e.g. arn:aws:sns:ap-southeast-2:123456789012:fog-mode-alerts)"
      );
    }

    if (!awsRegion && journeyStorageDriver !== "dynamodb") {
      issues.push(
        "AWS_REGION is required when NOTIFICATION_PROVIDER is sns"
      );
    }
  } else if (snsTopicArn && !SNS_TOPIC_ARN_REGEX.test(snsTopicArn)) {
    issues.push(
      "SNS_TOPIC_ARN must be a valid Amazon SNS topic ARN (e.g. arn:aws:sns:ap-southeast-2:123456789012:fog-mode-alerts)"
    );
  }

  if (issues.length > 0) {
    throw new ConfigError(
      `Invalid environment configuration: ${issues.join("; ")}`,
      issues
    );
  }

  return Object.freeze({
    nodeEnv,
    port,
    host,
    logLevel,
    corsOrigin: parseCorsOrigin(envSource.CORS_ORIGIN, nodeEnv),
    jsonBodyLimit,
    railcoreBaseUrl,
    railcoreKey,
    railcoreTimeoutMs,
    journeyStorageDriver,
    journeyStoragePath,
    awsRegion,
    dynamoTableName,
    dynamodbEndpoint,
    monitoringEnabled,
    monitoringSchedulerMode,
    monitoringIntervalMs,
    monitoringCycleTimeoutMs,
    monitoringDedupeWindowMs,
    monitoringLockTtlMs,
    monitoringEventsPath,
    notificationProvider,
    notificationsStoragePath,
    localNotificationsPath,
    notificationMaxRetries,
    notificationRetryDelayMs,
    snsTopicArn,
  });
}

import test from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config/env.js";

test("loadConfig applies defaults in test environment", () => {
  const config = loadConfig({ NODE_ENV: "test" }, { loadDotenv: false });

  assert.equal(config.nodeEnv, "test");
  assert.equal(config.port, 3000);
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.logLevel, "silent");
  assert.equal(config.corsOrigin, "*");
  assert.equal(config.jsonBodyLimit, "100kb");
  assert.equal(config.railcoreBaseUrl, "https://ir.railcore.tech/v1");
  assert.equal(config.railcoreTimeoutMs, 10000);
  assert.equal(config.journeyStorageDriver, "file");
  assert.equal(config.journeyStoragePath, "./data/journeys.json");
  assert.equal(Object.isFrozen(config), true);
});

test("loadConfig requires DYNAMODB_TABLE_NAME and AWS_REGION when JOURNEY_STORAGE_DRIVER is dynamodb", () => {
  assert.throws(
    () =>
      loadConfig(
        { NODE_ENV: "test", JOURNEY_STORAGE_DRIVER: "dynamodb" },
        { loadDotenv: false }
      ),
    (err) =>
      err instanceof ConfigError &&
      /DYNAMODB_TABLE_NAME/.test(err.message) &&
      /AWS_REGION/.test(err.message)
  );

  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: "test",
          JOURNEY_STORAGE_DRIVER: "dynamodb",
          DYNAMODB_TABLE_NAME: "fog-mode-table",
          AWS_REGION: "not_a_region",
        },
        { loadDotenv: false }
      ),
    (err) => err instanceof ConfigError && /AWS_REGION/.test(err.message)
  );

  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: "test",
          JOURNEY_STORAGE_DRIVER: "dynamodb",
          DYNAMODB_TABLE_NAME: "bad table!",
          AWS_REGION: "ap-south-1",
        },
        { loadDotenv: false }
      ),
    (err) =>
      err instanceof ConfigError && /DYNAMODB_TABLE_NAME/.test(err.message)
  );

  const valid = loadConfig(
    {
      NODE_ENV: "test",
      JOURNEY_STORAGE_DRIVER: "dynamodb",
      DYNAMODB_TABLE_NAME: "fog-mode-table",
      AWS_REGION: "ap-south-1",
      DYNAMODB_ENDPOINT: "http://localhost:8000",
    },
    { loadDotenv: false }
  );
  assert.equal(valid.journeyStorageDriver, "dynamodb");
  assert.equal(valid.dynamoTableName, "fog-mode-table");
  assert.equal(valid.awsRegion, "ap-south-1");
  assert.equal(valid.dynamodbEndpoint, "http://localhost:8000");
});

test("loadConfig requires SNS_TOPIC_ARN when NOTIFICATION_PROVIDER is sns", () => {
  assert.throws(
    () =>
      loadConfig(
        { NODE_ENV: "test", NOTIFICATION_PROVIDER: "sns" },
        { loadDotenv: false }
      ),
    (err) =>
      err instanceof ConfigError &&
      /SNS_TOPIC_ARN/.test(err.message) &&
      /AWS_REGION/.test(err.message)
  );

  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: "test",
          NOTIFICATION_PROVIDER: "sns",
          AWS_REGION: "ap-southeast-2",
          SNS_TOPIC_ARN: "not-an-arn",
        },
        { loadDotenv: false }
      ),
    (err) => err instanceof ConfigError && /SNS_TOPIC_ARN/.test(err.message)
  );

  const validSns = loadConfig(
    {
      NODE_ENV: "test",
      NOTIFICATION_PROVIDER: "sns",
      AWS_REGION: "ap-southeast-2",
      SNS_TOPIC_ARN: "arn:aws:sns:ap-southeast-2:123456789012:fog-mode-alerts",
    },
    { loadDotenv: false }
  );
  assert.equal(validSns.notificationProvider, "sns");
  assert.equal(
    validSns.snsTopicArn,
    "arn:aws:sns:ap-southeast-2:123456789012:fog-mode-alerts"
  );
});

test("loadConfig requires RAILCORE_KEY outside test mode without leaking secret values", () => {
  assert.throws(
    () =>
      loadConfig(
        { NODE_ENV: "production", PORT: "8080" },
        { loadDotenv: false }
      ),
    (err) => {
      assert.ok(err instanceof ConfigError);
      assert.match(err.message, /RAILCORE_KEY/);
      return true;
    }
  );
});

test("loadConfig parses valid production configuration and CORS origins", () => {
  const config = loadConfig(
    {
      NODE_ENV: "production",
      PORT: "8080",
      HOST: "127.0.0.1",
      LOG_LEVEL: "warn",
      CORS_ORIGIN: "https://app.example.com, https://admin.example.com",
      RAILCORE_KEY: "dummy-test-key",
      RAILCORE_BASE_URL: "https://ir.railcore.tech/v1/",
      RAILCORE_TIMEOUT_MS: "5000",
      JSON_BODY_LIMIT: "256kb",
    },
    { loadDotenv: false }
  );

  assert.equal(config.port, 8080);
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.logLevel, "warn");
  assert.deepEqual(config.corsOrigin, [
    "https://app.example.com",
    "https://admin.example.com",
  ]);
  assert.equal(config.railcoreBaseUrl, "https://ir.railcore.tech/v1");
  assert.equal(config.railcoreTimeoutMs, 5000);
  assert.equal(config.jsonBodyLimit, "256kb");
});

test("loadConfig defaults CORS_ORIGIN to false in production when omitted", () => {
  const config = loadConfig(
    {
      NODE_ENV: "production",
      RAILCORE_KEY: "dummy-test-key",
    },
    { loadDotenv: false }
  );

  assert.equal(config.corsOrigin, false);
  assert.equal(config.monitoringSchedulerMode, "external");
});

test("loadConfig defaults MONITORING_SCHEDULER_MODE to local outside production and validates overrides", () => {
  const devConfig = loadConfig(
    { NODE_ENV: "development", RAILCORE_KEY: "dummy-dev-key" },
    { loadDotenv: false }
  );
  assert.equal(devConfig.monitoringSchedulerMode, "local");
  assert.equal(devConfig.monitoringLockTtlMs, 60000);

  const overrideConfig = loadConfig(
    {
      NODE_ENV: "production",
      RAILCORE_KEY: "dummy-prod-key",
      MONITORING_SCHEDULER_MODE: "local",
      MONITORING_CYCLE_TIMEOUT_MS: "90000",
    },
    { loadDotenv: false }
  );
  assert.equal(overrideConfig.monitoringSchedulerMode, "local");
  assert.equal(overrideConfig.monitoringLockTtlMs, 105000);

  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: "test",
          MONITORING_SCHEDULER_MODE: "cron",
        },
        { loadDotenv: false }
      ),
    (err) =>
      err instanceof ConfigError && /MONITORING_SCHEDULER_MODE/.test(err.message)
  );
});

test("loadConfig rejects invalid values", () => {
  assert.throws(
    () =>
      loadConfig(
        {
          NODE_ENV: "staging",
          PORT: "99999",
          LOG_LEVEL: "verbose",
          JSON_BODY_LIMIT: "large",
          RAILCORE_BASE_URL: "ftp://invalid.local",
          RAILCORE_TIMEOUT_MS: "10",
          RAILCORE_KEY: "dummy",
        },
        { loadDotenv: false }
      ),
    (err) => {
      assert.ok(err instanceof ConfigError);
      assert.equal(err.issues.length, 6);
      return true;
    }
  );
});

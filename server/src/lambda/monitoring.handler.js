import { ConfigError, loadConfig } from "../config/env.js";
import { createDynamoDocClient } from "../repositories/dynamoClient.js";
import { createJourneyRepository } from "../repositories/journey.repository.js";
import { createMonitoringEventRepository } from "../repositories/monitoringEvent.repository.js";
import { createMonitoringLockRepository } from "../repositories/monitoringLock.repository.js";
import * as connectionRiskService from "../services/connectionRisk.service.js";
import { createJourneyService } from "../services/journey.service.js";
import { createMonitoringService } from "../services/monitoring.service.js";
import { createRailcoreService } from "../services/railcore.service.js";
import { createLogger } from "../utils/logger.js";

/**
 * Classifies the Lambda invocation source for structured logging and summary output.
 */
export function resolveInvocationTrigger(event) {
  if (
    event?.source === "aws.events" ||
    event?.["detail-type"] === "Scheduled Event"
  ) {
    return "eventbridge";
  }

  return "lambda";
}

function resolveForceFlag(event) {
  return event?.force === true || event?.detail?.force === true;
}

/**
 * Builds the monitoring runtime reusing Fog Mode's existing DynamoDB repositories,
 * RailCore service, risk engine, and monitoring service.
 *
 * Notification delivery is intentionally left unset (null) by default in Phase 1
 * because the local file adapter cannot write to Lambda's read-only code directory
 * and SNS/SQS event fan-out is handled in a subsequent phase.
 */
export function createMonitoringRuntime({
  env = process.env,
  config,
  logger,
  docClient,
  fetchImpl,
  notificationService = null,
  nowFn,
  requireDynamoDb = true,
} = {}) {
  const runtimeConfig = config || loadConfig(env, { loadDotenv: false });

  if (requireDynamoDb && runtimeConfig.journeyStorageDriver !== "dynamodb") {
    throw new ConfigError(
      "Invalid environment configuration: Lambda monitoring handler requires JOURNEY_STORAGE_DRIVER=dynamodb",
      ["JOURNEY_STORAGE_DRIVER must be dynamodb for Lambda execution"]
    );
  }

  const runtimeLogger =
    logger ||
    createLogger({
      level: runtimeConfig.logLevel,
      secretValues: [runtimeConfig.railcoreKey],
    });

  const runtimeDocClient =
    docClient ||
    (runtimeConfig.journeyStorageDriver === "dynamodb"
      ? createDynamoDocClient({ config: runtimeConfig })
      : undefined);

  const journeyRepository = createJourneyRepository({
    config: runtimeConfig,
    logger: runtimeLogger,
    docClient: runtimeDocClient,
  });

  const monitoringEventRepository = createMonitoringEventRepository({
    config: runtimeConfig,
    logger: runtimeLogger,
    docClient: runtimeDocClient,
  });

  const monitoringLockRepository = createMonitoringLockRepository({
    config: runtimeConfig,
    logger: runtimeLogger,
    docClient: runtimeDocClient,
    nowFn,
  });

  const railcoreService = createRailcoreService({
    config: runtimeConfig,
    fetchImpl,
    logger: runtimeLogger,
  });

  const journeyService = createJourneyService({
    journeyRepository,
    railcoreService,
    connectionRiskService,
  });

  const monitoringService = createMonitoringService({
    journeyRepository,
    monitoringEventRepository,
    monitoringLockRepository,
    journeyService,
    railcoreService,
    notificationService,
    logger: runtimeLogger,
    cycleTimeoutMs: runtimeConfig.monitoringCycleTimeoutMs,
    dedupeWindowMs: runtimeConfig.monitoringDedupeWindowMs,
    lockTtlMs: runtimeConfig.monitoringLockTtlMs,
  });

  return {
    config: runtimeConfig,
    logger: runtimeLogger,
    docClient: runtimeDocClient,
    journeyRepository,
    monitoringEventRepository,
    monitoringLockRepository,
    railcoreService,
    journeyService,
    monitoringService,
  };
}

/**
 * Creates a Node.js 22 AWS Lambda handler that executes exactly one monitoring
 * cycle per invocation and returns a structured summary.
 *
 * Dependencies are initialized lazily and cached across warm invocations.
 * Failed initializations are not cached so subsequent invocations can recover.
 */
export function createMonitoringLambdaHandler(options = {}) {
  let cachedRuntime = options.monitoringService
    ? {
        monitoringService: options.monitoringService,
        logger: options.logger || null,
      }
    : null;
  let initializationPromise = null;

  async function getRuntime() {
    if (cachedRuntime) {
      return cachedRuntime;
    }

    if (!initializationPromise) {
      initializationPromise = Promise.resolve()
        .then(() => createMonitoringRuntime(options))
        .then((runtime) => {
          cachedRuntime = runtime;
          return runtime;
        })
        .catch((err) => {
          initializationPromise = null;
          throw err;
        });
    }

    return initializationPromise;
  }

  return async function monitoringLambdaHandler(event = {}, context = {}) {
    const trigger = resolveInvocationTrigger(event);
    const force = resolveForceFlag(event);
    const invocationId =
      typeof context?.awsRequestId === "string" ? context.awsRequestId : null;
    const eventId = typeof event?.id === "string" ? event.id : null;
    const eventTime = typeof event?.time === "string" ? event.time : undefined;

    const runtime = await getRuntime();

    runtime.logger?.info("Lambda monitoring invocation received", {
      trigger,
      force,
      invocationId,
      eventId,
      eventTime,
    });

    try {
      const summary = await runtime.monitoringService.runMonitoringCycle({
        trigger,
        force,
      });

      const response = {
        ...summary,
        source: trigger,
        invocationId,
        eventId,
        ...(eventTime ? { eventTime } : {}),
      };

      runtime.logger?.info("Lambda monitoring invocation finished", {
        trigger,
        invocationId,
        eventId,
        cycleId: response.cycleId,
        status: response.status,
        reason: response.reason ?? null,
        totalActive: response.totalActive ?? null,
        checkedCount: response.checkedCount ?? null,
        failedCount: response.failedCount ?? null,
        skippedCount: response.skippedCount ?? null,
        transitionCount: response.transitionCount ?? null,
        durationMs: response.durationMs ?? null,
      });

      return response;
    } catch (err) {
      runtime.logger?.error("Lambda monitoring invocation failed", {
        trigger,
        invocationId,
        eventId,
        err,
      });
      throw err;
    }
  };
}

/**
 * Default AWS Lambda entry point (`src/lambda/monitoring.handler.handler`).
 */
export const handler = createMonitoringLambdaHandler();

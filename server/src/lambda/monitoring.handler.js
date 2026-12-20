import { ConfigError, loadConfig } from "../config/env.js";
import { createDynamoDocClient } from "../repositories/dynamoClient.js";
import { createJourneyRepository } from "../repositories/journey.repository.js";
import { createMonitoringEventRepository } from "../repositories/monitoringEvent.repository.js";
import { createMonitoringLockRepository } from "../repositories/monitoringLock.repository.js";
import { createNotificationRepository } from "../repositories/notification.repository.js";
import { createNotificationAdapter } from "../notifications/notification.adapter.js";
import { createSnsClient } from "../notifications/snsClient.js";
import { createSubscriptionService } from "../notifications/snsSubscription.service.js";
import * as connectionRiskService from "../services/connectionRisk.service.js";
import { createJourneyService } from "../services/journey.service.js";
import { createMonitoringService } from "../services/monitoring.service.js";
import { createNotificationService } from "../services/notification.service.js";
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
 * RailCore service, risk engine, monitoring service, and SNS notification service.
 *
 * When NOTIFICATION_PROVIDER is "local" and no notification override is injected,
 * notification delivery stays disabled (null) because the local file adapter cannot
 * write to Lambda's read-only code directory.
 */
export function createMonitoringRuntime({
  env = process.env,
  config,
  logger,
  docClient,
  snsClient,
  notificationAdapter,
  fetchImpl,
  notificationService,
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

  const shouldWireNotifications =
    notificationService === undefined &&
    (runtimeConfig.notificationProvider === "sns" || Boolean(notificationAdapter));

  let runtimeNotificationRepository = null;
  let runtimeSnsClient = snsClient;
  let runtimeNotificationAdapter = notificationAdapter || null;
  let runtimeSubscriptionService = null;
  let runtimeNotificationService = notificationService ?? null;

  if (shouldWireNotifications) {
    runtimeNotificationRepository = createNotificationRepository({
      config: runtimeConfig,
      logger: runtimeLogger,
      docClient: runtimeDocClient,
    });

    if (!runtimeSnsClient && runtimeConfig.notificationProvider === "sns") {
      runtimeSnsClient = createSnsClient({ config: runtimeConfig });
    }

    if (!runtimeNotificationAdapter) {
      runtimeNotificationAdapter = createNotificationAdapter({
        config: runtimeConfig,
        logger: runtimeLogger,
        snsClient: runtimeSnsClient,
      });
    }

    runtimeSubscriptionService = createSubscriptionService({
      config: runtimeConfig,
      snsClient: runtimeSnsClient,
      journeyRepository,
      logger: runtimeLogger,
    });

    runtimeNotificationService = createNotificationService({
      notificationRepository: runtimeNotificationRepository,
      monitoringEventRepository,
      journeyRepository,
      deliveryAdapter: runtimeNotificationAdapter,
      subscriptionService: runtimeSubscriptionService,
      logger: runtimeLogger,
      maxRetries: runtimeConfig.notificationMaxRetries,
      retryDelayMs: runtimeConfig.notificationRetryDelayMs,
    });
  }

  const monitoringService = createMonitoringService({
    journeyRepository,
    monitoringEventRepository,
    monitoringLockRepository,
    journeyService,
    railcoreService,
    notificationService: runtimeNotificationService,
    logger: runtimeLogger,
    cycleTimeoutMs: runtimeConfig.monitoringCycleTimeoutMs,
    dedupeWindowMs: runtimeConfig.monitoringDedupeWindowMs,
    lockTtlMs: runtimeConfig.monitoringLockTtlMs,
  });

  return {
    config: runtimeConfig,
    logger: runtimeLogger,
    docClient: runtimeDocClient,
    snsClient: runtimeSnsClient,
    journeyRepository,
    monitoringEventRepository,
    monitoringLockRepository,
    notificationRepository: runtimeNotificationRepository,
    notificationAdapter: runtimeNotificationAdapter,
    notificationService: runtimeNotificationService,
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
 * Default AWS Lambda handler re-exported by `src/lambda/monitoring.js`
 * (`src/lambda/monitoring.handler`).
 */
export const handler = createMonitoringLambdaHandler();

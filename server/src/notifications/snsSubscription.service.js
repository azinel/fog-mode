import {
  GetSubscriptionAttributesCommand,
  ListSubscriptionsByTopicCommand,
  SetSubscriptionAttributesCommand,
  SubscribeCommand,
  UnsubscribeCommand,
} from "@aws-sdk/client-sns";

const SENTINEL_FILTER_ID = "__none__";

export function normalizeEmail(email) {
  if (typeof email !== "string") {
    return null;
  }
  const trimmed = email.trim().toLowerCase();
  return trimmed || null;
}

function isConfirmedSubscriptionArn(arn) {
  return typeof arn === "string" && arn.startsWith("arn:");
}

function isPendingArn(arn) {
  return (
    typeof arn === "string" &&
    arn.trim().toLowerCase().replace(/\s+/g, "") === "pendingconfirmation"
  );
}

function toSafeSubscriptionError(err) {
  const code =
    err?.code ||
    (typeof err?.name === "string" && err.name !== "Error"
      ? err.name
      : "SNS_SUBSCRIBE_FAILED");
  return `Subscription failed (${code})`;
}

/**
 * Builds an SNS FilterPolicy JSON string strictly scoped to specific journey IDs.
 * Never returns an empty/broadcast policy.
 */
export function buildJourneyFilterPolicy(journeyIds) {
  const uniqueIds = Array.from(
    new Set(
      (Array.isArray(journeyIds) ? journeyIds : [])
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean)
    )
  ).sort();

  return JSON.stringify({
    journeyId: uniqueIds.length > 0 ? uniqueIds : [SENTINEL_FILTER_ID],
  });
}

/**
 * Local/development subscription service stub that never contacts AWS SNS.
 * Tracks email as Pending Confirmation so the UI flow remains truthful without
 * claiming an AWS confirmation email was actually sent.
 */
export function createLocalSubscriptionService({ logger } = {}) {
  return {
    name: "local",

    async ensureSubscriptionForJourney(journey) {
      const email = normalizeEmail(journey?.passengerEmail);
      if (!email) {
        return {
          status: null,
          subscriptionArn: null,
          error: null,
          updatedAt: null,
        };
      }

      const now = new Date().toISOString();
      logger?.info("Local mode email subscription recorded (SNS disabled)", {
        journeyId: journey.id,
      });

      return {
        status: "PENDING_CONFIRMATION",
        subscriptionArn: null,
        error: null,
        updatedAt: now,
        provider: "local",
      };
    },

    async syncSubscriptionForJourney(journey) {
      const email = normalizeEmail(journey?.passengerEmail);
      if (!email) {
        return {
          status: null,
          subscriptionArn: null,
          error: null,
          updatedAt: null,
        };
      }

      return {
        status: journey.notificationSubscriptionStatus || "PENDING_CONFIRMATION",
        subscriptionArn: journey.notificationSubscriptionArn || null,
        error: journey.notificationSubscriptionError || null,
        updatedAt: new Date().toISOString(),
        provider: "local",
      };
    },

    async removeJourneyFromSubscription() {
      return { removed: true, provider: "local" };
    },
  };
}

/**
 * AWS SNS subscription manager backed by AWS SDK v3.
 * Enforces passenger isolation by applying journeyId-scoped FilterPolicy attributes
 * (FilterPolicyScope = MessageAttributes) to every email subscription.
 */
export function createSnsSubscriptionService({
  snsClient,
  topicArn,
  journeyRepository,
  logger,
} = {}) {
  async function listEmailSubscriptionsForTopic() {
    const matches = [];
    let nextToken;

    do {
      const response = await snsClient.send(
        new ListSubscriptionsByTopicCommand({
          TopicArn: topicArn,
          ...(nextToken ? { NextToken: nextToken } : {}),
        })
      );

      for (const sub of response?.Subscriptions || []) {
        if (String(sub?.Protocol || "").toLowerCase() === "email") {
          matches.push(sub);
        }
      }

      nextToken = response?.NextToken;
    } while (nextToken);

    return matches;
  }

  async function findExistingEmailSubscription(normalizedEmail) {
    const subs = await listEmailSubscriptionsForTopic();
    const forEmail = subs.filter(
      (sub) => normalizeEmail(sub?.Endpoint) === normalizedEmail
    );

    if (forEmail.length === 0) {
      return null;
    }

    // Prefer a confirmed ARN if both confirmed and pending entries exist
    const confirmed = forEmail.find((sub) =>
      isConfirmedSubscriptionArn(sub?.SubscriptionArn)
    );
    return confirmed || forEmail[0];
  }

  async function getJourneyIdsForEmail(normalizedEmail, { includeId, excludeId } = {}) {
    const ids = new Set();

    if (journeyRepository && typeof journeyRepository.findAll === "function") {
      const allJourneys = await journeyRepository.findAll();
      for (const item of allJourneys) {
        if (
          item?.id !== excludeId &&
          item?.monitoringStatus !== "ARCHIVED" &&
          normalizeEmail(item?.passengerEmail) === normalizedEmail
        ) {
          ids.add(item.id);
        }
      }
    }

    if (includeId && includeId !== excludeId) {
      ids.add(includeId);
    }

    return Array.from(ids);
  }

  async function applyJourneyFilterPolicy(subscriptionArn, journeyIds) {
    const filterPolicy = buildJourneyFilterPolicy(journeyIds);

    await snsClient.send(
      new SetSubscriptionAttributesCommand({
        SubscriptionArn: subscriptionArn,
        AttributeName: "FilterPolicyScope",
        AttributeValue: "MessageAttributes",
      })
    );

    await snsClient.send(
      new SetSubscriptionAttributesCommand({
        SubscriptionArn: subscriptionArn,
        AttributeName: "FilterPolicy",
        AttributeValue: filterPolicy,
      })
    );

    return filterPolicy;
  }

  function assertConfigured() {
    if (!snsClient || typeof snsClient.send !== "function") {
      const err = new Error("SNS client is not configured");
      err.code = "SNS_NOT_CONFIGURED";
      throw err;
    }
    if (!topicArn) {
      const err = new Error("SNS topic ARN is not configured");
      err.code = "SNS_TOPIC_MISSING";
      throw err;
    }
  }

  async function resolveSubscriptionState(journey, { allowCreate = false } = {}) {
    const email = normalizeEmail(journey?.passengerEmail);
    if (!email) {
      return {
        status: null,
        subscriptionArn: null,
        error: null,
        updatedAt: null,
      };
    }

    const now = new Date().toISOString();

    try {
      assertConfigured();

      const existing = await findExistingEmailSubscription(email);

      if (existing) {
        if (isConfirmedSubscriptionArn(existing.SubscriptionArn)) {
          // Verify PendingConfirmation attribute directly from SNS before reporting Confirmed
          let isPending = false;
          try {
            const attrsRes = await snsClient.send(
              new GetSubscriptionAttributesCommand({
                SubscriptionArn: existing.SubscriptionArn,
              })
            );
            isPending =
              String(attrsRes?.Attributes?.PendingConfirmation || "").toLowerCase() ===
              "true";
          } catch (attrErr) {
            logger?.warn("Unable to read SNS subscription attributes; checking filter update", {
              journeyId: journey.id,
              errorCode: attrErr?.code || attrErr?.name || "SNS_ATTR_ERROR",
            });
          }

          const desiredJourneyIds = await getJourneyIdsForEmail(email, {
            includeId: journey.monitoringStatus !== "ARCHIVED" ? journey.id : undefined,
          });

          await applyJourneyFilterPolicy(existing.SubscriptionArn, desiredJourneyIds);

          if (isPending) {
            return {
              status: "PENDING_CONFIRMATION",
              subscriptionArn: null,
              error: null,
              updatedAt: now,
              provider: "sns",
            };
          }

          logger?.info("SNS email subscription confirmed and filtered by journeyId", {
            journeyId: journey.id,
            journeyCount: desiredJourneyIds.length,
          });

          return {
            status: "CONFIRMED",
            subscriptionArn: existing.SubscriptionArn,
            error: null,
            updatedAt: now,
            provider: "sns",
          };
        }

        if (isPendingArn(existing.SubscriptionArn)) {
          logger?.info("SNS email subscription already pending confirmation", {
            journeyId: journey.id,
          });
          return {
            status: "PENDING_CONFIRMATION",
            subscriptionArn: null,
            error: null,
            updatedAt: now,
            provider: "sns",
          };
        }
      }

      if (!allowCreate) {
        // Subscription not found when checking status — keep or mark failed cleanly
        return {
          status: "FAILED",
          subscriptionArn: null,
          error: "Subscription not found on SNS topic",
          updatedAt: now,
          provider: "sns",
        };
      }

      const desiredJourneyIds = await getJourneyIdsForEmail(email, {
        includeId: journey.id,
      });

      const response = await snsClient.send(
        new SubscribeCommand({
          TopicArn: topicArn,
          Protocol: "email",
          Endpoint: email,
          ReturnSubscriptionArn: true,
          Attributes: {
            FilterPolicyScope: "MessageAttributes",
            FilterPolicy: buildJourneyFilterPolicy(desiredJourneyIds),
          },
        })
      );

      const returnedArn = response?.SubscriptionArn;
      if (isConfirmedSubscriptionArn(returnedArn)) {
        // Check whether SNS returned a real ARN while still pending confirmation
        let isPending = false;
        try {
          const attrsRes = await snsClient.send(
            new GetSubscriptionAttributesCommand({
              SubscriptionArn: returnedArn,
            })
          );
          isPending =
            String(attrsRes?.Attributes?.PendingConfirmation || "").toLowerCase() ===
            "true";
        } catch {
          // For email protocol, treat newly created subscription as pending unless confirmed
          isPending = true;
        }

        logger?.info("SNS email subscription created", {
          journeyId: journey.id,
          pendingConfirmation: isPending,
        });

        return {
          status: isPending ? "PENDING_CONFIRMATION" : "CONFIRMED",
          subscriptionArn: isPending ? null : returnedArn,
          error: null,
          updatedAt: now,
          provider: "sns",
        };
      }

      logger?.info("SNS email confirmation requested", {
        journeyId: journey.id,
      });

      return {
        status: "PENDING_CONFIRMATION",
        subscriptionArn: null,
        error: null,
        updatedAt: now,
        provider: "sns",
      };
    } catch (err) {
      const safeError = toSafeSubscriptionError(err);
      logger?.error("SNS email subscription failed", {
        journeyId: journey.id,
        errorCode: err?.code || err?.name || "SNS_SUBSCRIBE_FAILED",
      });

      return {
        status: "FAILED",
        subscriptionArn: null,
        error: safeError,
        updatedAt: now,
        provider: "sns",
      };
    }
  }

  return {
    name: "sns",

    async ensureSubscriptionForJourney(journey) {
      return resolveSubscriptionState(journey, { allowCreate: true });
    },

    async syncSubscriptionForJourney(journey) {
      return resolveSubscriptionState(journey, { allowCreate: false });
    },

    async removeJourneyFromSubscription(journey) {
      const email = normalizeEmail(journey?.passengerEmail);
      if (!email) {
        return { removed: false, reason: "NO_EMAIL" };
      }

      try {
        assertConfigured();
        const existing = await findExistingEmailSubscription(email);
        if (!existing || !isConfirmedSubscriptionArn(existing.SubscriptionArn)) {
          return { removed: false, reason: "NO_CONFIRMED_SUBSCRIPTION" };
        }

        const remainingJourneyIds = await getJourneyIdsForEmail(email, {
          excludeId: journey.id,
        });

        if (remainingJourneyIds.length === 0) {
          await snsClient.send(
            new UnsubscribeCommand({
              SubscriptionArn: existing.SubscriptionArn,
            })
          );
          logger?.info("Unsubscribed email with no remaining monitored journeys", {
            journeyId: journey.id,
          });
          return { removed: true, unsubscribed: true };
        }

        await applyJourneyFilterPolicy(existing.SubscriptionArn, remainingJourneyIds);
        logger?.info("Updated SNS filter policy after removing journey", {
          journeyId: journey.id,
          remainingCount: remainingJourneyIds.length,
        });
        return { removed: true, unsubscribed: false };
      } catch (err) {
        logger?.warn("Failed to update SNS subscription after journey change", {
          journeyId: journey.id,
          errorCode: err?.code || err?.name || "SNS_FILTER_UPDATE_FAILED",
        });
        return { removed: false, error: toSafeSubscriptionError(err) };
      }
    },
  };
}

/**
 * Factory selecting SNS subscription manager when NOTIFICATION_PROVIDER=sns
 * and local stub otherwise.
 */
export function createSubscriptionService({
  config,
  snsClient,
  journeyRepository,
  logger,
} = {}) {
  if (config?.notificationProvider === "sns") {
    return createSnsSubscriptionService({
      snsClient,
      topicArn: config.snsTopicArn,
      journeyRepository,
      logger,
    });
  }

  return createLocalSubscriptionService({ logger });
}

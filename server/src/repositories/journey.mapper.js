/**
 * DynamoDB single-table key and item mapping helpers for Journey records.
 */
export function buildJourneyPk(id) {
  return `JOURNEY#${id}`;
}

export const JOURNEY_SK = "METADATA";

export function buildCompositeKey({
  firstTrainNumber,
  connectingTrainNumber,
  interchangeStationCode,
  journeyDate,
}) {
  return `${firstTrainNumber}#${connectingTrainNumber}#${interchangeStationCode}#${journeyDate}`;
}

export function toDynamoJourneyItem(journey) {
  return {
    PK: buildJourneyPk(journey.id),
    SK: JOURNEY_SK,
    GSI1PK: `DATE#${journey.journeyDate}`,
    GSI1SK: `COMPOSITE#${buildCompositeKey(journey)}`,
    entityType: "JOURNEY",
    id: journey.id,
    firstTrainNumber: journey.firstTrainNumber,
    connectingTrainNumber: journey.connectingTrainNumber,
    interchangeStationCode: journey.interchangeStationCode,
    minimumTransferMinutes: journey.minimumTransferMinutes,
    journeyDate: journey.journeyDate,
    monitoringStatus: journey.monitoringStatus,
    passengerEmail: journey.passengerEmail ?? null,
    notificationSubscriptionArn: journey.notificationSubscriptionArn ?? null,
    notificationSubscriptionStatus: journey.notificationSubscriptionStatus ?? null,
    notificationSubscriptionError: journey.notificationSubscriptionError ?? null,
    notificationSubscriptionUpdatedAt:
      journey.notificationSubscriptionUpdatedAt ?? null,
    latestRisk: journey.latestRisk ?? null,
    latestRiskAssessment: journey.latestRiskAssessment ?? null,
    lastCheckedAt: journey.lastCheckedAt ?? null,
    lastCheckStatus: journey.lastCheckStatus ?? null,
    lastCheckError: journey.lastCheckError ?? null,
    lastTransitionAt: journey.lastTransitionAt ?? null,
    version: typeof journey.version === "number" ? journey.version : 1,
    createdAt: journey.createdAt,
    updatedAt: journey.updatedAt,
  };
}

export function fromDynamoJourneyItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }

  return {
    id: item.id,
    firstTrainNumber: item.firstTrainNumber,
    connectingTrainNumber: item.connectingTrainNumber,
    interchangeStationCode: item.interchangeStationCode,
    minimumTransferMinutes: item.minimumTransferMinutes,
    journeyDate: item.journeyDate,
    monitoringStatus: item.monitoringStatus,
    passengerEmail: item.passengerEmail ?? null,
    notificationSubscriptionArn: item.notificationSubscriptionArn ?? null,
    notificationSubscriptionStatus: item.notificationSubscriptionStatus ?? null,
    notificationSubscriptionError: item.notificationSubscriptionError ?? null,
    notificationSubscriptionUpdatedAt:
      item.notificationSubscriptionUpdatedAt ?? null,
    latestRisk: item.latestRisk ?? null,
    latestRiskAssessment: item.latestRiskAssessment ?? null,
    lastCheckedAt: item.lastCheckedAt ?? null,
    lastCheckStatus: item.lastCheckStatus ?? null,
    lastCheckError: item.lastCheckError ?? null,
    lastTransitionAt: item.lastTransitionAt ?? null,
    version: typeof item.version === "number" ? item.version : 1,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

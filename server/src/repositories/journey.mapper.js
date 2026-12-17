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
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

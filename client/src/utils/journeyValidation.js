const TRAIN_REGEX = /^\d{4,6}$/;
const STATION_REGEX = /^[A-Z0-9]{1,8}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isValidCalendarDate(dateStr) {
  if (!DATE_REGEX.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Validates journey creation/update form fields matching backend rules.
 */
export function validateJourneyForm(values, { requireEmail = true } = {}) {
  const errors = {};
  const first = String(values.firstTrainNumber || "").trim();
  const connecting = String(values.connectingTrainNumber || "").trim();
  const station = String(values.interchangeStationCode || "")
    .trim()
    .toUpperCase();
  const date = String(values.journeyDate || "").trim();
  const email = String(values.passengerEmail || "").trim().toLowerCase();
  const buffer = Number(values.minimumTransferMinutes);

  if (!TRAIN_REGEX.test(first)) {
    errors.firstTrainNumber = "Enter a 4 to 6 digit train number (e.g. 69188).";
  }

  if (!TRAIN_REGEX.test(connecting)) {
    errors.connectingTrainNumber = "Enter a 4 to 6 digit connecting train number.";
  } else if (first && connecting === first) {
    errors.connectingTrainNumber =
      "Connecting train must be different from the first train.";
  }

  if (!STATION_REGEX.test(station)) {
    errors.interchangeStationCode =
      "Enter 1 to 8 alphanumeric characters (e.g. RTM).";
  }

  if (!isValidCalendarDate(date)) {
    errors.journeyDate = "Enter a valid calendar date (YYYY-MM-DD).";
  }

  if (!email) {
    if (requireEmail) {
      errors.passengerEmail =
        "Enter the passenger email address for journey alerts.";
    }
  } else if (email.length > 254 || !EMAIL_REGEX.test(email)) {
    errors.passengerEmail = "Enter a valid email address (e.g. passenger@example.com).";
  }

  if (
    values.minimumTransferMinutes === "" ||
    values.minimumTransferMinutes === null ||
    values.minimumTransferMinutes === undefined ||
    !Number.isFinite(buffer) ||
    buffer < 0 ||
    buffer > 1440
  ) {
    errors.minimumTransferMinutes =
      "Buffer must be a number between 0 and 1440 minutes.";
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    normalized: {
      firstTrainNumber: first,
      connectingTrainNumber: connecting,
      interchangeStationCode: station,
      journeyDate: date,
      minimumTransferMinutes: buffer,
      ...(email ? { passengerEmail: email } : {}),
      ...(values.monitoringStatus
        ? { monitoringStatus: String(values.monitoringStatus).toUpperCase() }
        : {}),
    },
  };
}

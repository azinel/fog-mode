import { ValidationError } from "../utils/errors.js";

/**
 * Evaluates whether a rail connection is feasible given arrival, departure,
 * and minimum transfer buffer in minutes.
 */
export function calculateConnectionRisk({
  trainArrival,
  trainDeparture,
  minimumTransferMinutes = 10,
}) {
  if (!trainArrival || !trainDeparture) {
    throw new ValidationError("Arrival and departure timestamps are required", [
      { location: "body", field: "trainArrival", message: "trainArrival and trainDeparture are required" },
    ]);
  }

  if (
    typeof minimumTransferMinutes !== "number" ||
    !Number.isFinite(minimumTransferMinutes) ||
    minimumTransferMinutes < 0
  ) {
    throw new ValidationError("Invalid transfer buffer", [
      {
        location: "body",
        field: "minimumTransferMinutes",
        message: "minimumTransferMinutes must be a non-negative number",
      },
    ]);
  }

  const arrival = new Date(trainArrival);
  const departure = new Date(trainDeparture);

  if (Number.isNaN(arrival.getTime()) || Number.isNaN(departure.getTime())) {
    throw new ValidationError("Invalid train arrival or departure timestamp", [
      {
        location: "body",
        field: "trainArrival",
        message: "trainArrival and trainDeparture must be valid ISO-8601 timestamps",
      },
    ]);
  }

  if (departure <= arrival) {
    throw new ValidationError(
      "Connecting train must depart after the first train arrives",
      [
        {
          location: "body",
          field: "trainDeparture",
          message: "trainDeparture must be later than trainArrival",
        },
      ]
    );
  }

  const availableMinutes = (departure - arrival) / 60000;
  const remainingBuffer = availableMinutes - minimumTransferMinutes;
  const risk = remainingBuffer <= 0 ? "AT RISK" : "FEASIBLE";

  return {
    availableMinutes,
    minimumTransferMinutes,
    remainingBuffer,
    risk,
  };
}


function calculateConnectionRisk({
  trainArrival,
  trainDeparture,
  minimumTransferMinutes = 10,
}) {
  try {
    console.log("\n--- Fog Mode: Connection Risk Check ---");

    // 1. Validate required inputs
    if (!trainArrival || !trainDeparture) {
      throw new Error("Arrival or departure time is missing.");
    }

    // 2. Validate transfer buffer
    if (
      typeof minimumTransferMinutes !== "number" ||
      !Number.isFinite(minimumTransferMinutes) ||
      minimumTransferMinutes < 0
    ) {
      throw new Error("Minimum transfer time must be a valid non-negative number.");
    }

    // 3. Parse timestamps
    const arrival = new Date(trainArrival);
    const departure = new Date(trainDeparture);

    if (
      Number.isNaN(arrival.getTime()) ||
      Number.isNaN(departure.getTime())
    ) {
      throw new Error("Invalid train arrival or departure timestamp.");
    }

    // 4. Validate chronological order
    if (departure <= arrival) {
      throw new Error("Connecting train must depart after the first train arrives.");
    }

    // 5. Calculate connection buffer
    const availableMinutes = (departure - arrival) / 60000;
    const remainingBuffer = availableMinutes - minimumTransferMinutes;

    const risk = remainingBuffer <= 0 ? "AT RISK" : "FEASIBLE";

    const result = {
      availableMinutes,
      minimumTransferMinutes,
      remainingBuffer,
      risk,
    };

    console.log("Connection analysis:", result);
    console.log(`Result: CONNECTION ${risk}`);

    return result;
  } catch (error) {
    console.error("[RISK CALCULATION ERROR]", error.message);
    return null;
  }
}

// Sample connection
calculateConnectionRisk({
  trainArrival: "2026-12-17T20:45:00+05:30",
  trainDeparture: "2026-12-17T21:00:00+05:30",
  minimumTransferMinutes: 10,
});

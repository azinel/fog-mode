import test from "node:test";
import assert from "node:assert/strict";
import { calculateConnectionRisk } from "../src/services/connectionRisk.service.js";
import { ValidationError } from "../src/utils/errors.js";

test("calculateConnectionRisk marks feasible connection", () => {
  const result = calculateConnectionRisk({
    trainArrival: "2026-12-17T20:45:00+05:30",
    trainDeparture: "2026-12-17T21:00:00+05:30",
    minimumTransferMinutes: 10,
  });

  assert.deepEqual(result, {
    availableMinutes: 15,
    minimumTransferMinutes: 10,
    remainingBuffer: 5,
    risk: "FEASIBLE",
  });
});

test("calculateConnectionRisk marks tight connection as AT RISK", () => {
  const result = calculateConnectionRisk({
    trainArrival: "2026-12-17T20:50:00+05:30",
    trainDeparture: "2026-12-17T21:00:00+05:30",
    minimumTransferMinutes: 10,
  });

  assert.deepEqual(result, {
    availableMinutes: 10,
    minimumTransferMinutes: 10,
    remainingBuffer: 0,
    risk: "AT RISK",
  });
});

test("calculateConnectionRisk throws ValidationError when departure <= arrival", () => {
  assert.throws(
    () =>
      calculateConnectionRisk({
        trainArrival: "2026-12-17T21:00:00+05:30",
        trainDeparture: "2026-12-17T20:45:00+05:30",
        minimumTransferMinutes: 10,
      }),
    (err) => err instanceof ValidationError && err.statusCode === 400
  );
});

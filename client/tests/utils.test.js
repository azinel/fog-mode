import test from "node:test";
import assert from "node:assert/strict";
import { validateJourneyForm } from "../src/utils/journeyValidation.js";
import {
  formatDelay,
  formatMinutesSigned,
  getRiskMeta,
  getTimingTypeMeta,
} from "../src/utils/formatters.js";

test("validateJourneyForm validates fields, distinct trains, calendar dates, email, and uppercases station", () => {
  const valid = validateJourneyForm({
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "rtm",
    journeyDate: "2026-12-18",
    minimumTransferMinutes: "15",
    passengerEmail: "Passenger@Example.com",
  });

  assert.equal(valid.isValid, true);
  assert.equal(valid.normalized.interchangeStationCode, "RTM");
  assert.equal(valid.normalized.minimumTransferMinutes, 15);
  assert.equal(valid.normalized.passengerEmail, "passenger@example.com");

  const editWithoutEmail = validateJourneyForm(
    {
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      journeyDate: "2026-12-18",
      minimumTransferMinutes: "15",
      passengerEmail: "",
    },
    { requireEmail: false }
  );
  assert.equal(editWithoutEmail.isValid, true);

  const invalid = validateJourneyForm({
    firstTrainNumber: "69188",
    connectingTrainNumber: "69188",
    interchangeStationCode: "TOO_LONG_CODE",
    journeyDate: "2026-02-30",
    minimumTransferMinutes: -3,
    passengerEmail: "not-an-email",
  });

  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.connectingTrainNumber);
  assert.ok(invalid.errors.interchangeStationCode);
  assert.ok(invalid.errors.journeyDate);
  assert.ok(invalid.errors.minimumTransferMinutes);
  assert.ok(invalid.errors.passengerEmail);
});

test("getTimingTypeMeta distinguishes scheduled, estimated, predicted, confirmed_live, and unknown", () => {
  assert.equal(
    getTimingTypeMeta({
      live: { timingBasis: "ACTUAL", timingClassification: "confirmed_live", isConfirmedLive: true },
    }).label,
    "Confirmed Live"
  );
  assert.equal(
    getTimingTypeMeta({
      live: { timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
    }).label,
    "Predicted"
  );
  assert.equal(
    getTimingTypeMeta({
      live: { timingBasis: "ESTIMATED", timingClassification: "predicted", isConfirmedLive: false },
    }).label,
    "Estimated"
  );
  assert.equal(
    getTimingTypeMeta({
      live: { timingBasis: "LIVE", timingClassification: "predicted", isConfirmedLive: false },
    }).label,
    "Estimated"
  );
  assert.equal(
    getTimingTypeMeta({
      scheduled: { arrival: "10:00" },
    }).label,
    "Scheduled Only"
  );
  assert.equal(getTimingTypeMeta(null).label, "Unknown");
});

test("risk and delay formatters preserve unknown and zero semantics", () => {
  assert.equal(getRiskMeta("SAFE").tone, "safe");
  assert.equal(getRiskMeta("AT_RISK").tone, "at_risk");
  assert.equal(getRiskMeta("MISSED").tone, "missed");
  assert.equal(getRiskMeta("UNKNOWN").tone, "unknown");
  assert.equal(formatMinutesSigned(null), "Unknown");
  assert.equal(formatMinutesSigned(12), "+12m");
  assert.equal(formatMinutesSigned(-4), "-4m");
  assert.equal(formatDelay(null), "Delay unknown");
  assert.equal(formatDelay(0), "On time (0m)");
});

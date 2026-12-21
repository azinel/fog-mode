import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPassengerEmailBody,
  buildPassengerEmailSubject,
} from "../src/notifications/emailTemplates.js";

const CASES = [
  {
    riskLevel: "SAFE",
    expectedHeadline: "Connection currently appears feasible.",
    expectedSubject: "Fog Mode | Connection Feasible: 20962 -> 19038 at BRC",
    notification: {
      id: "11111111-1111-4111-8111-111111111111",
      eventId: "22222222-2222-4222-8222-222222222222",
      journeyId: "33333333-3333-4333-8333-333333333333",
      firstTrainNumber: "20962",
      connectingTrainNumber: "19038",
      interchangeStationCode: "BRC",
      journeyDate: "2026-12-22",
      riskLevel: "SAFE",
      eventTimestamp: "2026-12-21T01:02:00.000Z",
      reasons: ["Confirmed live reports indicate 34 min available transfer time at BRC."],
      assessment: {
        availableMinutes: 34,
        requiredBufferMinutes: 20,
        confidence: {
          level: "high",
          inboundTimingType: "confirmed_live",
          outboundTimingType: "confirmed_live",
          isStale: false,
          hasConflicts: false,
        },
      },
    },
  },
  {
    riskLevel: "AT_RISK",
    expectedHeadline: "Connection has limited transfer time.",
    expectedSubject: "Fog Mode | Connection At Risk: 69188 -> 12951 at RTM",
    notification: {
      id: "44444444-4444-4444-8444-444444444444",
      journeyId: "55555555-5555-4555-8555-555555555555",
      firstTrainNumber: "69188",
      connectingTrainNumber: "12951",
      interchangeStationCode: "RTM",
      journeyDate: "2026-12-22",
      riskLevel: "AT_RISK",
      eventTimestamp: "2026-12-21T01:02:00.000Z",
      reasons: [
        "Inbound train 69188 is running 18 min late at Ratlam Junction (RTM).",
        "Available transfer time (12 min) falls 3 min short of your 15 min buffer.",
      ],
      assessment: {
        availableMinutes: 12,
        requiredBufferMinutes: 15,
        confidence: {
          level: "medium",
          inboundTimingType: "confirmed_live",
          outboundTimingType: "predicted",
          isStale: false,
          hasConflicts: false,
        },
      },
    },
  },
  {
    riskLevel: "MISSED",
    expectedHeadline: "Connection appears missed based on available timings.",
    expectedSubject: "Fog Mode | Connection Missed: 12424 -> 12302 at CNB",
    notification: {
      id: "66666666-6666-4666-8666-666666666666",
      journeyId: "77777777-7777-4777-8777-777777777777",
      firstTrainNumber: "12424",
      connectingTrainNumber: "12302",
      interchangeStationCode: "CNB",
      journeyDate: "2026-12-22",
      riskLevel: "MISSED",
      eventTimestamp: "2026-12-21T01:02:00.000Z",
      reasons: [
        "Inbound train 12424 is delayed by 68 min due to dense winter fog near CNB.",
        "Connecting train 12302 departs 14 min before the inbound train arrives.",
      ],
      assessment: {
        availableMinutes: -14,
        requiredBufferMinutes: 20,
        confidence: {
          level: "high",
          inboundTimingType: "confirmed_live",
          outboundTimingType: "confirmed_live",
          isStale: false,
          hasConflicts: false,
        },
      },
    },
  },
  {
    riskLevel: "UNKNOWN",
    expectedHeadline:
      "Unable to reliably assess the connection because of missing, stale or conflicting data.",
    expectedSubject: "Fog Mode | Status Unconfirmed: 12954 -> 12215 at KOTA",
    notification: {
      id: "88888888-8888-4888-8888-888888888888",
      journeyId: "99999999-9999-4999-8999-999999999999",
      firstTrainNumber: "12954",
      connectingTrainNumber: "12215",
      interchangeStationCode: "KOTA",
      journeyDate: "2026-12-22",
      riskLevel: "UNKNOWN",
      eventTimestamp: "2026-12-21T01:02:00.000Z",
      reasons: [
        "[Controlled E2E Test] Internal test message secret@example.com UPSTREAM_RATE_LIMITED",
        "Inbound feed is stale (42 min old) with conflicting stop reports (SNS_UNAVAILABLE).",
        "Outbound delay is missing; Fog Mode never treats missing delay as zero.",
      ],
      assessment: {
        availableMinutes: null,
        requiredBufferMinutes: 15,
        confidence: {
          level: "low",
          inboundTimingType: "predicted",
          outboundTimingType: "scheduled",
          isStale: true,
          hasConflicts: true,
          hasMissingDelay: true,
        },
      },
    },
  },
];

test("Passenger plain-text email templates cover all 4 risk states and strip internal/PII data", () => {
  for (const c of CASES) {
    const subject = buildPassengerEmailSubject(c.notification);
    const body = buildPassengerEmailBody(c.notification);

    assert.equal(subject, c.expectedSubject);
    assert.ok(subject.length <= 100);
    assert.ok(body.includes("FOG MODE"));
    assert.ok(body.includes(c.expectedHeadline));
    assert.ok(body.includes(c.notification.firstTrainNumber));
    assert.ok(body.includes(c.notification.connectingTrainNumber));
    assert.ok(body.includes(c.notification.interchangeStationCode));
    assert.ok(body.includes(c.notification.journeyDate));
    assert.ok(body.includes("Assessed at:"));
    assert.ok(body.includes("DATA CONFIDENCE & FRESHNESS"));
    assert.ok(body.includes("RECOMMENDED NEXT STEPS"));

    // Never expose raw JSON, UUIDs, internal error codes, PII, or dev/test messages
    assert.equal(body.trim().startsWith("{"), false);
    assert.equal(body.includes(c.notification.id), false);
    assert.equal(body.includes(c.notification.journeyId), false);
    assert.equal(body.includes("secret@example.com"), false);
    assert.equal(body.includes("UPSTREAM_RATE_LIMITED"), false);
    assert.equal(body.includes("SNS_UNAVAILABLE"), false);
    assert.equal(/Controlled E2E Test/i.test(body), false);
  }
});

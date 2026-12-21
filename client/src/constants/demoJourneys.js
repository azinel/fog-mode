/**
 * Isolated client-only SIMULATED / DEMO journey scenarios.
 *
 * SAFETY GUARANTEES:
 * - Never persisted to DynamoDB or sent to any backend API.
 * - Never triggers EventBridge monitoring cycles or SNS emails.
 * - Never mixed into real passenger journey KPIs or counts.
 * - Verified against server/src/services/connectionRisk.service.js in tests.
 */

export const DEMO_JOURNEYS = Object.freeze([
  {
    id: "demo-safe",
    isDemo: true,
    scenarioLabel: "Safe Transfer",
    scenarioSummary: "Confirmed live reports show comfortable margin above minimum buffer.",
    firstTrainNumber: "20962",
    connectingTrainNumber: "19038",
    interchangeStationCode: "BRC",
    journeyDate: "2026-12-22",
    minimumTransferMinutes: 20,
    monitoringStatus: "DEMO",
    latestRisk: "SAFE",
    lastCheckedAt: "2026-12-21T01:02:00.000Z",
    riskInput: {
      minimumTransferMinutes: 20,
      referenceTime: "2026-12-21T01:02:00.000Z",
      inbound: {
        stop: {
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          scheduled: { arrival: "2026-12-22T17:40:00+05:30" },
          live: {
            arrival: "2026-12-22T17:46:00+05:30",
            timingBasis: "ACTUAL",
            timingClassification: "confirmed_live",
            isConfirmedLive: true,
          },
          delay: { arrivalMinutes: 6 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 2, retrievedAt: "2026-12-21T01:00:00.000Z" },
        hasConflicts: false,
      },
      outbound: {
        stop: {
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          scheduled: { departure: "2026-12-22T18:20:00+05:30" },
          live: {
            departure: "2026-12-22T18:20:00+05:30",
            timingBasis: "CONFIRMED",
            timingClassification: "confirmed_live",
            isConfirmedLive: true,
          },
          delay: { departureMinutes: 0 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 1, retrievedAt: "2026-12-21T01:01:00.000Z" },
        hasConflicts: false,
      },
    },
    latestRiskAssessment: {
      risk: "SAFE",
      availableMinutes: 34,
      requiredBufferMinutes: 20,
      remainingBufferMinutes: 14,
      confidence: {
        level: "high",
        status: "confirmed",
        inboundTimingType: "confirmed_live",
        outboundTimingType: "confirmed_live",
        isStale: false,
        hasConflicts: false,
        hasMissingDelay: false,
      },
      details: {
        inboundArrival: "2026-12-22T17:46:00+05:30",
        outboundDeparture: "2026-12-22T18:20:00+05:30",
        inboundDelayMinutes: 6,
        outboundDelayMinutes: 0,
        stationCode: "BRC",
      },
      reasons: [
        "Confirmed live reports indicate 34 min available transfer time at BRC.",
        "Remaining buffer (+14 min) comfortably exceeds your 20 min requirement.",
      ],
    },
    inboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "BDTS",
          stationName: "Bandra Terminus",
          scheduled: { departure: "12:15" },
          live: { departure: "12:17", timingClassification: "confirmed_live", isConfirmedLive: true },
        },
        {
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          platform: "2",
          scheduled: { arrival: "2026-12-22T17:40:00+05:30" },
          live: { arrival: "2026-12-22T17:46:00+05:30", timingClassification: "confirmed_live", isConfirmedLive: true },
          delay: { arrivalMinutes: 6 },
        },
      ],
    },
    outboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          platform: "3",
          scheduled: { departure: "2026-12-22T18:20:00+05:30" },
          live: { departure: "2026-12-22T18:20:00+05:30", timingClassification: "confirmed_live", isConfirmedLive: true },
          delay: { departureMinutes: 0 },
        },
        {
          stationCode: "ADI",
          stationName: "Ahmedabad Jn",
          scheduled: { arrival: "20:05" },
          live: { arrival: "20:05", timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
        },
      ],
    },
  },
  {
    id: "demo-at-risk",
    isDemo: true,
    scenarioLabel: "Limited Buffer",
    scenarioSummary: "Inbound fog delay erodes transfer window below the required 15 min buffer.",
    firstTrainNumber: "69188",
    connectingTrainNumber: "12951",
    interchangeStationCode: "RTM",
    journeyDate: "2026-12-22",
    minimumTransferMinutes: 15,
    monitoringStatus: "DEMO",
    latestRisk: "AT_RISK",
    lastCheckedAt: "2026-12-21T01:02:00.000Z",
    riskInput: {
      minimumTransferMinutes: 15,
      referenceTime: "2026-12-21T01:02:00.000Z",
      inbound: {
        stop: {
          stationCode: "RTM",
          stationName: "Ratlam Junction",
          scheduled: { arrival: "2026-12-22T18:00:00+05:30" },
          live: {
            arrival: "2026-12-22T18:18:00+05:30",
            timingBasis: "ACTUAL",
            timingClassification: "confirmed_live",
            isConfirmedLive: true,
          },
          delay: { arrivalMinutes: 18 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 3, retrievedAt: "2026-12-21T00:59:00.000Z" },
        hasConflicts: false,
      },
      outbound: {
        stop: {
          stationCode: "RTM",
          stationName: "Ratlam Junction",
          scheduled: { departure: "2026-12-22T18:30:00+05:30" },
          live: {
            departure: "2026-12-22T18:30:00+05:30",
            timingBasis: "PREDICTED",
            timingClassification: "predicted",
            isConfirmedLive: false,
          },
          delay: { departureMinutes: 0 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 4, retrievedAt: "2026-12-21T00:58:00.000Z" },
        hasConflicts: false,
      },
    },
    latestRiskAssessment: {
      risk: "AT_RISK",
      availableMinutes: 12,
      requiredBufferMinutes: 15,
      remainingBufferMinutes: -3,
      confidence: {
        level: "medium",
        status: "partial",
        inboundTimingType: "confirmed_live",
        outboundTimingType: "predicted",
        isStale: false,
        hasConflicts: false,
        hasMissingDelay: false,
      },
      details: {
        inboundArrival: "2026-12-22T18:18:00+05:30",
        outboundDeparture: "2026-12-22T18:30:00+05:30",
        inboundDelayMinutes: 18,
        outboundDelayMinutes: 0,
        stationCode: "RTM",
      },
      reasons: [
        "Inbound train 69188 is running 18 min late at Ratlam Junction (RTM).",
        "Available transfer time (12 min) falls 3 min short of your 15 min buffer.",
        "Outbound departure relies on predicted timing and could shift.",
      ],
    },
    inboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "BRC",
          stationName: "Vadodara Jn",
          scheduled: { departure: "14:10" },
          live: { departure: "14:15", timingClassification: "confirmed_live", isConfirmedLive: true },
        },
        {
          stationCode: "RTM",
          stationName: "Ratlam Junction",
          platform: "4",
          scheduled: { arrival: "2026-12-22T18:00:00+05:30" },
          live: { arrival: "2026-12-22T18:18:00+05:30", timingClassification: "confirmed_live", isConfirmedLive: true },
          delay: { arrivalMinutes: 18 },
        },
      ],
    },
    outboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "RTM",
          stationName: "Ratlam Junction",
          platform: "5",
          scheduled: { departure: "2026-12-22T18:30:00+05:30" },
          live: { departure: "2026-12-22T18:30:00+05:30", timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
          delay: { departureMinutes: 0 },
        },
        {
          stationCode: "NDLS",
          stationName: "New Delhi",
          scheduled: { arrival: "06:30" },
          live: { arrival: "06:30", timingBasis: "ESTIMATED", timingClassification: "predicted", isConfirmedLive: false },
        },
      ],
    },
  },
  {
    id: "demo-missed",
    isDemo: true,
    scenarioLabel: "Missed Connection",
    scenarioSummary: "Severe fog delay places inbound arrival 14 min after connecting departure.",
    firstTrainNumber: "12424",
    connectingTrainNumber: "12302",
    interchangeStationCode: "CNB",
    journeyDate: "2026-12-22",
    minimumTransferMinutes: 20,
    monitoringStatus: "DEMO",
    latestRisk: "MISSED",
    lastCheckedAt: "2026-12-21T01:02:00.000Z",
    riskInput: {
      minimumTransferMinutes: 20,
      referenceTime: "2026-12-21T01:02:00.000Z",
      inbound: {
        stop: {
          stationCode: "CNB",
          stationName: "Kanpur Central",
          scheduled: { arrival: "2026-12-22T21:06:00+05:30" },
          live: {
            arrival: "2026-12-22T22:14:00+05:30",
            timingBasis: "ACTUAL",
            timingClassification: "confirmed_live",
            isConfirmedLive: true,
          },
          delay: { arrivalMinutes: 68 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 2, retrievedAt: "2026-12-21T01:00:00.000Z" },
        hasConflicts: false,
      },
      outbound: {
        stop: {
          stationCode: "CNB",
          stationName: "Kanpur Central",
          scheduled: { departure: "2026-12-22T22:00:00+05:30" },
          live: {
            departure: "2026-12-22T22:00:00+05:30",
            timingBasis: "CONFIRMED",
            timingClassification: "confirmed_live",
            isConfirmedLive: true,
          },
          delay: { departureMinutes: 0 },
          cancelled: false,
        },
        freshness: { state: "FRESH", ageMinutes: 2, retrievedAt: "2026-12-21T01:00:00.000Z" },
        hasConflicts: false,
      },
    },
    latestRiskAssessment: {
      risk: "MISSED",
      availableMinutes: -14,
      requiredBufferMinutes: 20,
      remainingBufferMinutes: -34,
      confidence: {
        level: "high",
        status: "confirmed",
        inboundTimingType: "confirmed_live",
        outboundTimingType: "confirmed_live",
        isStale: false,
        hasConflicts: false,
        hasMissingDelay: false,
      },
      details: {
        inboundArrival: "2026-12-22T22:14:00+05:30",
        outboundDeparture: "2026-12-22T22:00:00+05:30",
        inboundDelayMinutes: 68,
        outboundDelayMinutes: 0,
        stationCode: "CNB",
      },
      reasons: [
        "Inbound train 12424 is delayed by 68 min due to dense winter fog near CNB.",
        "Connecting train 12302 departs 14 min before the inbound train arrives.",
      ],
    },
    inboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "NDLS",
          stationName: "New Delhi",
          scheduled: { departure: "16:20" },
          live: { departure: "16:45", timingClassification: "confirmed_live", isConfirmedLive: true },
        },
        {
          stationCode: "CNB",
          stationName: "Kanpur Central",
          platform: "1",
          scheduled: { arrival: "2026-12-22T21:06:00+05:30" },
          live: { arrival: "2026-12-22T22:14:00+05:30", timingClassification: "confirmed_live", isConfirmedLive: true },
          delay: { arrivalMinutes: 68 },
        },
      ],
    },
    outboundTrainData: {
      freshness: { state: "FRESH" },
      stops: [
        {
          stationCode: "CNB",
          stationName: "Kanpur Central",
          platform: "6",
          scheduled: { departure: "2026-12-22T22:00:00+05:30" },
          live: { departure: "2026-12-22T22:00:00+05:30", timingClassification: "confirmed_live", isConfirmedLive: true },
          delay: { departureMinutes: 0 },
        },
        {
          stationCode: "HWH",
          stationName: "Howrah Jn",
          scheduled: { arrival: "09:55" },
          live: { arrival: "09:55", timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
        },
      ],
    },
  },
  {
    id: "demo-unknown",
    isDemo: true,
    scenarioLabel: "Unconfirmed Data",
    scenarioSummary: "Stale feed and conflicting stop reports prevent reliable classification.",
    firstTrainNumber: "12954",
    connectingTrainNumber: "12215",
    interchangeStationCode: "KOTA",
    journeyDate: "2026-12-22",
    minimumTransferMinutes: 15,
    monitoringStatus: "DEMO",
    latestRisk: "UNKNOWN",
    lastCheckedAt: "2026-12-21T01:02:00.000Z",
    riskInput: {
      minimumTransferMinutes: 15,
      referenceTime: "2026-12-21T01:02:00.000Z",
      inbound: {
        stop: {
          stationCode: "KOTA",
          stationName: "Kota Junction",
          scheduled: { arrival: "2026-12-22T22:25:00+05:30" },
          live: {
            arrival: "2026-12-22T22:25:00+05:30",
            timingBasis: "PREDICTED",
            timingClassification: "predicted",
            isConfirmedLive: false,
          },
          delay: { arrivalMinutes: null },
          cancelled: false,
        },
        freshness: { state: "STALE", ageMinutes: 42, retrievedAt: "2026-12-21T00:20:00.000Z" },
        hasConflicts: true,
      },
      outbound: {
        stop: {
          stationCode: "KOTA",
          stationName: "Kota Junction",
          scheduled: { departure: "2026-12-22T23:05:00+05:30" },
          live: null,
          delay: { departureMinutes: null },
          cancelled: false,
        },
        freshness: { state: "UNKNOWN", ageMinutes: null, retrievedAt: null },
        hasConflicts: false,
      },
    },
    latestRiskAssessment: {
      risk: "UNKNOWN",
      availableMinutes: 40,
      requiredBufferMinutes: 15,
      remainingBufferMinutes: 25,
      confidence: {
        level: "low",
        status: "insufficient",
        inboundTimingType: "predicted",
        outboundTimingType: "scheduled",
        isStale: true,
        hasConflicts: true,
        hasMissingDelay: true,
      },
      details: {
        inboundArrival: "2026-12-22T22:25:00+05:30",
        outboundDeparture: "2026-12-22T23:05:00+05:30",
        inboundDelayMinutes: null,
        outboundDelayMinutes: null,
        stationCode: "KOTA",
      },
      reasons: [
        "Inbound feed is stale (42 min old) with conflicting stop reports.",
        "Outbound delay is missing; Fog Mode never treats missing delay as zero.",
        "Scheduled-only and predicted timings are never promoted to SAFE.",
      ],
    },
    inboundTrainData: {
      freshness: { state: "STALE" },
      stops: [
        {
          stationCode: "NZM",
          stationName: "Hazrat Nizamuddin",
          scheduled: { departure: "17:15" },
          live: { departure: "17:15", timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
        },
        {
          stationCode: "KOTA",
          stationName: "Kota Junction",
          platform: "2",
          scheduled: { arrival: "2026-12-22T22:25:00+05:30" },
          live: { arrival: "2026-12-22T22:25:00+05:30", timingBasis: "PREDICTED", timingClassification: "predicted", isConfirmedLive: false },
        },
      ],
    },
    outboundTrainData: {
      freshness: { state: "UNKNOWN" },
      stops: [
        {
          stationCode: "KOTA",
          stationName: "Kota Junction",
          platform: "4",
          scheduled: { departure: "2026-12-22T23:05:00+05:30" },
        },
        {
          stationCode: "BDTS",
          stationName: "Bandra Terminus",
          scheduled: { arrival: "11:25" },
        },
      ],
    },
  },
]);

export function findDemoJourneyById(id) {
  return DEMO_JOURNEYS.find((d) => d.id === id) || null;
}

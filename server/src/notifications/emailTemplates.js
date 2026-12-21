const RISK_TEMPLATES = Object.freeze({
  SAFE: {
    subjectPrefix: "Connection Feasible",
    headline: "Connection currently appears feasible.",
    guidance: [
      "- Keep an eye on platform announcements as you approach the interchange.",
      "- Head directly to your connecting platform upon arrival to preserve your margin.",
      "- You will receive another alert if live conditions change.",
    ],
  },
  AT_RISK: {
    subjectPrefix: "Connection At Risk",
    headline: "Connection has limited transfer time.",
    guidance: [
      "- Move promptly toward the connecting platform as soon as your inbound train arrives.",
      "- Check live platform boards and confirm whether the connecting train is also delayed.",
      "- Identify the next available connecting service in case the delay increases.",
    ],
  },
  MISSED: {
    subjectPrefix: "Connection Missed",
    headline: "Connection appears missed based on available timings.",
    guidance: [
      "- Verify the latest status of your connecting train directly at the station or with the railway operator.",
      "- Speak with station staff or check booking options for the next available service.",
      "- Keep your ticket handy for any onward travel or delay assistance.",
    ],
  },
  UNKNOWN: {
    subjectPrefix: "Status Unconfirmed",
    headline:
      "Unable to reliably assess the connection because of missing, stale or conflicting data.",
    guidance: [
      "- Do not assume either train is running on time when live data is unconfirmed.",
      "- Verify current arrivals, departures, and platforms with official station announcements.",
      "- Fog Mode will send an updated alert once reliable live timings become available.",
    ],
  },
});

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const DEV_TAG_PATTERN = /^\s*\[[^\]]*(?:test|debug|dev|e2e|simulated|internal)[^\]]*\]\s*/i;
const INTERNAL_CODE_PATTERN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;

function sanitizePassengerText(raw) {
  if (typeof raw !== "string") {
    return "";
  }
  let text = raw.replace(/[\r\n]+/g, " ").trim();
  if (!text) return "";

  // Never surface developer/test prefixed notes or raw internal payloads
  if (DEV_TAG_PATTERN.test(text) || /^\{.*\}$/.test(text)) {
    return "";
  }

  text = text.replace(EMAIL_PATTERN, "[redacted]");
  text = text.replace(UUID_PATTERN, "").replace(/\s+/g, " ").trim();

  // Drop bare internal error codes like (UPSTREAM_RATE_LIMITED) or code mentions
  text = text
    .replace(/\(\s*[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\s*\)/g, "")
    .replace(INTERNAL_CODE_PATTERN, (match) => {
      // Keep the four human-readable risk labels inside explanatory prose
      if (match === "AT_RISK") return "At Risk";
      return "";
    })
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();

  return text;
}

function formatAssessmentTimestamp(timestamp) {
  if (!timestamp) {
    return "Unavailable";
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return "Unavailable";
  }
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date);
  return `${formatted} UTC`;
}

function formatMinutesLine(availableMinutes, requiredBufferMinutes) {
  const lines = [];
  if (typeof availableMinutes === "number" && Number.isFinite(availableMinutes)) {
    const rounded = Math.round(availableMinutes);
    lines.push(`Available Transfer : ${rounded} min`);
  }
  if (
    typeof requiredBufferMinutes === "number" &&
    Number.isFinite(requiredBufferMinutes)
  ) {
    lines.push(`Required Buffer    : ${Math.round(requiredBufferMinutes)} min`);
  }
  if (
    typeof availableMinutes === "number" &&
    Number.isFinite(availableMinutes) &&
    typeof requiredBufferMinutes === "number" &&
    Number.isFinite(requiredBufferMinutes)
  ) {
    const diff = Math.round(availableMinutes - requiredBufferMinutes);
    const sign = diff > 0 ? "+" : "";
    lines.push(`Transfer Margin    : ${sign}${diff} min`);
  }
  return lines;
}

function formatConfidenceAndFreshness(confidence) {
  if (!confidence || typeof confidence !== "object") {
    return "Confidence: Not reported | Data Freshness: Live feed status unavailable";
  }

  const levelMap = {
    high: "High",
    medium: "Medium",
    low: "Low",
    none: "Unavailable",
  };
  const timingMap = {
    confirmed_live: "confirmed live",
    predicted: "predicted",
    estimated: "estimated",
    scheduled: "scheduled only",
    unknown: "unavailable",
  };

  const level = levelMap[confidence.level] || "Limited";
  const inbound = timingMap[confidence.inboundTimingType] || "unavailable";
  const outbound = timingMap[confidence.outboundTimingType] || "unavailable";

  let freshness = "Fresh";
  if (confidence.isStale) {
    freshness = "Stale or delayed updates";
  } else if (confidence.hasConflicts) {
    freshness = "Conflicting timing reports detected";
  } else if (confidence.hasMissingDelay) {
    freshness = "Incomplete delay information";
  }

  return `Confidence: ${level} (Inbound: ${inbound}, Outbound: ${outbound}) | Freshness: ${freshness}`;
}

function buildFallbackExplanation(riskLevel) {
  switch (riskLevel) {
    case "SAFE":
      return "Current live timings show sufficient transfer time above your minimum buffer.";
    case "AT_RISK":
      return "Current timings leave less transfer time than your configured minimum buffer.";
    case "MISSED":
      return "The inbound train is projected to arrive too late to make the connecting departure.";
    default:
      return "Fog Mode could not confirm both train timings reliably and treats uncertainty conservatively.";
  }
}

function normalizeRiskKey(riskLevel) {
  const key = String(riskLevel || "UNKNOWN").toUpperCase();
  return Object.prototype.hasOwnProperty.call(RISK_TEMPLATES, key) ? key : "UNKNOWN";
}

/**
 * Formats a concise, meaningful plain-text SNS email subject (<= 100 chars).
 */
export function buildPassengerEmailSubject(notification) {
  const riskKey = normalizeRiskKey(notification?.riskLevel);
  const template = RISK_TEMPLATES[riskKey];
  const first = String(notification?.firstTrainNumber || "").trim();
  const connecting = String(notification?.connectingTrainNumber || "").trim();
  const station = String(notification?.interchangeStationCode || "").trim();

  const routePart =
    first && connecting && station
      ? `${first} -> ${connecting} at ${station}`
      : "Monitored Connection";

  return `Fog Mode | ${template.subjectPrefix}: ${routePart}`
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 100);
}

/**
 * Renders a readable, passenger-facing plain-text email without JSON,
 * internal IDs, error codes, email addresses, or developer/test messages.
 */
export function buildPassengerEmailBody(notification) {
  const riskKey = normalizeRiskKey(notification?.riskLevel);
  const template = RISK_TEMPLATES[riskKey];
  const assessment = notification?.assessment || {};

  const first = String(notification?.firstTrainNumber || "Unknown").trim();
  const connecting = String(notification?.connectingTrainNumber || "Unknown").trim();
  const station = String(notification?.interchangeStationCode || "Unknown").trim();
  const journeyDate = String(notification?.journeyDate || "Not specified").trim();

  const availableMinutes =
    assessment.availableMinutes ?? notification?.availableMinutes ?? null;
  const requiredBufferMinutes =
    assessment.requiredBufferMinutes ?? notification?.requiredBufferMinutes ?? null;
  const confidence = assessment.confidence ?? notification?.confidence ?? null;

  const cleanedReasons = (Array.isArray(notification?.reasons) ? notification.reasons : [])
    .map(sanitizePassengerText)
    .filter(Boolean)
    .slice(0, 4);

  const explanationLines =
    cleanedReasons.length > 0
      ? cleanedReasons.map((r) => `- ${r}`)
      : [`- ${buildFallbackExplanation(riskKey)}`];

  const transferLines = formatMinutesLine(availableMinutes, requiredBufferMinutes);
  const assessedAt = formatAssessmentTimestamp(
    notification?.eventTimestamp || notification?.assessedAt
  );

  const sections = [
    "FOG MODE — Winter Railway Connection Intelligence",
    "=================================================",
    "",
    `STATUS: ${riskKey === "AT_RISK" ? "AT RISK" : riskKey}`,
    template.headline,
    "",
    "JOURNEY DETAILS",
    "---------------",
    `Inbound Train      : ${first}`,
    `Connecting Train   : ${connecting}`,
    `Interchange        : ${station}`,
    `Journey Date       : ${journeyDate}`,
    ...transferLines,
    "",
    "WHY YOU RECEIVED THIS ALERT",
    "---------------------------",
    ...explanationLines,
    "",
    "DATA CONFIDENCE & FRESHNESS",
    "---------------------------",
    formatConfidenceAndFreshness(confidence),
    "",
    "RECOMMENDED NEXT STEPS",
    "----------------------",
    ...template.guidance,
    "",
    `Assessed at: ${assessedAt}`,
    "",
    "--",
    "You are receiving this alert because you subscribed to updates for this",
    "journey on Fog Mode. Confirm official train timings at the station before",
    "making final travel changes.",
  ];

  return sections.join("\n");
}

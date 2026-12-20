export const RISK_META = Object.freeze({
  SAFE: {
    label: "Safe",
    tone: "safe",
    summary: "Confirmed transfer buffer available",
  },
  AT_RISK: {
    label: "At Risk",
    tone: "at_risk",
    summary: "Insufficient transfer buffer",
  },
  MISSED: {
    label: "Missed",
    tone: "missed",
    summary: "Connection impossible or cancelled",
  },
  UNKNOWN: {
    label: "Unknown",
    tone: "unknown",
    summary: "Unconfirmed, stale, or unavailable data",
  },
});

export function getRiskMeta(risk) {
  return RISK_META[risk] || RISK_META.UNKNOWN;
}

export const SUBSCRIPTION_STATUS_META = Object.freeze({
  CONFIRMED: {
    label: "Confirmed",
    tone: "safe",
    description: "Email subscription confirmed; alerts filtered to this journey.",
  },
  PENDING_CONFIRMATION: {
    label: "Pending Confirmation",
    tone: "at_risk",
    description:
      "AWS SNS sent a confirmation email. Confirm the link in your inbox before alerts can be delivered.",
  },
  FAILED: {
    label: "Failed",
    tone: "missed",
    description: "Unable to subscribe this email address with AWS SNS.",
  },
  NOT_CONFIGURED: {
    label: "No Email",
    tone: "unknown",
    description: "Add a passenger email via Edit Journey to receive alerts.",
  },
});

export function getSubscriptionStatusMeta(status, passengerEmail) {
  if (!passengerEmail) {
    return SUBSCRIPTION_STATUS_META.NOT_CONFIGURED;
  }
  return (
    SUBSCRIPTION_STATUS_META[status] || SUBSCRIPTION_STATUS_META.PENDING_CONFIRMATION
  );
}

export const TIMING_TYPE_META = Object.freeze({
  confirmed_live: {
    label: "Confirmed Live",
    tone: "confirmed",
    description: "Actual or confirmed live report",
  },
  predicted: {
    label: "Predicted",
    tone: "predicted",
    description: "Model-predicted timing, not yet confirmed",
  },
  estimated: {
    label: "Estimated",
    tone: "estimated",
    description: "Estimated timing from feed, unconfirmed",
  },
  scheduled: {
    label: "Scheduled Only",
    tone: "scheduled",
    description: "Timetable schedule without live updates",
  },
  unknown: {
    label: "Unknown",
    tone: "unknown",
    description: "Timing source unavailable",
  },
});

export function getTimingTypeMeta(stopOrType) {
  if (!stopOrType) {
    return TIMING_TYPE_META.unknown;
  }

  if (typeof stopOrType === "string") {
    return TIMING_TYPE_META[stopOrType] || TIMING_TYPE_META.unknown;
  }

  const live = stopOrType.live;
  if (!live) {
    return stopOrType.scheduled?.arrival || stopOrType.scheduled?.departure
      ? TIMING_TYPE_META.scheduled
      : TIMING_TYPE_META.unknown;
  }

  if (live.isConfirmedLive || live.timingClassification === "confirmed_live") {
    return TIMING_TYPE_META.confirmed_live;
  }

  const basis = String(live.timingBasis || "").toUpperCase();
  if (
    live.timingClassification === "scheduled" ||
    basis === "SCHEDULED" ||
    basis === "TIMETABLE"
  ) {
    return TIMING_TYPE_META.scheduled;
  }

  if (
    basis === "ESTIMATED" ||
    basis === "FORECAST" ||
    basis === "EXPECTED" ||
    basis === "APPROXIMATE" ||
    (live.timingClassification === "predicted" && basis === "LIVE")
  ) {
    return TIMING_TYPE_META.estimated;
  }

  if (live.timingClassification === "predicted" || basis === "PREDICTED") {
    return TIMING_TYPE_META.predicted;
  }

  return TIMING_TYPE_META.unknown;
}

export const NOTIFICATION_TYPE_META = Object.freeze({
  CONNECTION_AT_RISK: {
    label: "Connection at risk",
    tone: "at_risk",
  },
  CONNECTION_MISSED: {
    label: "Connection missed",
    tone: "missed",
  },
  CONNECTION_RISK_IMPROVED: {
    label: "Connection risk improved",
    tone: "safe",
  },
  MONITORING_DATA_UNAVAILABLE: {
    label: "Monitoring data unavailable",
    tone: "unknown",
  },
});

export function formatMinutesSigned(minutes) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) {
    return "Unknown";
  }
  const rounded = Math.round(minutes);
  return rounded > 0 ? `+${rounded}m` : `${rounded}m`;
}

export function formatMinutesPlain(minutes) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) {
    return "Unavailable";
  }
  return `${Math.round(minutes)} min`;
}

export function formatDelay(minutes) {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) {
    return "Delay unknown";
  }
  if (minutes === 0) {
    return "On time (0m)";
  }
  return minutes > 0 ? `Delayed +${minutes}m` : `Early ${minutes}m`;
}

export function formatTimingValue(value) {
  if (!value || typeof value !== "string") {
    return "Unavailable";
  }
  const trimmed = value.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return trimmed;
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "short",
    hour12: false,
  }).format(date);
}

export function formatDateTime(value) {
  if (!value) {
    return "Never";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatRelativeTime(value, nowMs = Date.now()) {
  if (!value) {
    return "Never checked";
  }
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) {
    return String(value);
  }
  const diffSec = Math.round((nowMs - ms) / 1000);
  if (Math.abs(diffSec) < 45) {
    return "Just now";
  }
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) {
    return diffMin > 0 ? `${diffMin}m ago` : `in ${Math.abs(diffMin)}m`;
  }
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) {
    return diffHr > 0 ? `${diffHr}h ago` : `in ${Math.abs(diffHr)}h`;
  }
  return formatDateTime(value);
}

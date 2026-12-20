import { useCallback, useEffect, useState } from "react";
import { apiClient } from "../../api/client.js";
import {
  formatDateTime,
  formatMinutesPlain,
  formatMinutesSigned,
  getRiskMeta,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { ConnectionTimeline } from "../journeys/ConnectionTimeline.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { StateNotice } from "../ui/StateNotice.jsx";
import { SubscriptionBadge } from "../ui/SubscriptionBadge.jsx";
import { TimingBasisBadge } from "../ui/TimingBasisBadge.jsx";

async function fetchTrainWithFallback(client, trainNumber) {
  try {
    const live = await client.getTrainLive(trainNumber);
    return { data: live, source: "live", error: null };
  } catch (liveErr) {
    try {
      const schedule = await client.getTrainSchedule(trainNumber);
      return {
        data: schedule,
        source: "schedule",
        error: liveErr?.message || "Live feed unavailable",
      };
    } catch (schedErr) {
      return {
        data: null,
        source: "none",
        error: liveErr?.message || schedErr?.message || "Train feed unavailable",
      };
    }
  }
}

function computeMeterPercent(availableMinutes, requiredMinutes) {
  if (
    typeof availableMinutes !== "number" ||
    !Number.isFinite(availableMinutes) ||
    typeof requiredMinutes !== "number" ||
    requiredMinutes <= 0
  ) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((availableMinutes / requiredMinutes) * 100)));
}

export function JourneyDetailView({
  journeyId,
  onBack,
  onEditJourney,
  onTogglePause,
  onDeleteJourney,
  client = apiClient,
}) {
  const [journey, setJourney] = useState(null);
  const [inboundResult, setInboundResult] = useState({ data: null, source: "none", error: null });
  const [outboundResult, setOutboundResult] = useState({ data: null, source: "none", error: null });
  const [events, setEvents] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [syncingSub, setSyncingSub] = useState(false);
  const [subNotice, setSubNotice] = useState(null);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await client.getJourney(journeyId, { includeRisk: true });
      setJourney(detail);

      const [inRes, outRes, eventList, notifList] = await Promise.all([
        fetchTrainWithFallback(client, detail.firstTrainNumber),
        fetchTrainWithFallback(client, detail.connectingTrainNumber),
        client.listMonitoringEvents({ journeyId: detail.id }).catch(() => []),
        client.listNotifications({ journeyId: detail.id }).catch(() => []),
      ]);

      setInboundResult(inRes);
      setOutboundResult(outRes);
      setEvents(Array.isArray(eventList) ? eventList : []);
      setNotifications(Array.isArray(notifList) ? notifList : []);
    } catch (err) {
      setError({
        message: err?.message || "Failed to load journey details",
        code: err?.code || null,
        status: err?.status || 0,
      });
    } finally {
      setLoading(false);
    }
  }, [client, journeyId]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  if (loading) {
    return (
      <div className="db-panel">
        <div className="db-panel-body db-stack-sm">
          <p style={{ margin: 0, color: "var(--db-text-secondary)", fontSize: 13 }}>
            Loading connection timeline and live risk evaluation...
          </p>
          <div className="db-skeleton-row" />
          <div className="db-skeleton-row" />
        </div>
      </div>
    );
  }

  if (error || !journey) {
    return (
      <div className="db-stack">
        <StateNotice
          tone="error"
          title="Unable to load journey"
          message={
            error
              ? `${error.message}${error.code ? ` (${error.code})` : ""}`
              : "Journey not found"
          }
          action={
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={loadDetails}>
                Retry
              </button>
              <button type="button" className="btn btn-sm" onClick={onBack}>
                Back to Journeys
              </button>
            </div>
          }
        />
      </div>
    );
  }

  async function handleSyncSubscription() {
    if (!journey) return;
    setSyncingSub(true);
    setSubNotice(null);
    try {
      const updated = await client.syncJourneySubscription(journey.id);
      setJourney((prev) => (prev ? { ...prev, ...updated } : updated));
      if (updated.notificationSubscriptionStatus === "CONFIRMED") {
        setSubNotice("Email subscription confirmed. Alerts are filtered to this journey.");
      } else if (updated.notificationSubscriptionStatus === "PENDING_CONFIRMATION") {
        setSubNotice(
          "Still waiting for confirmation. Open the confirmation email from AWS SNS and click the link."
        );
      } else {
        setSubNotice(
          updated.notificationSubscriptionError || "Unable to verify subscription status."
        );
      }
    } catch (err) {
      setSubNotice(err?.message || "Failed to check subscription status.");
    } finally {
      setSyncingSub(false);
    }
  }

  const inboundTrain = inboundResult.data;
  const outboundTrain = outboundResult.data;
  const assessment = journey.riskAssessment || journey.latestRiskAssessment;
  const risk = assessment?.risk || journey.latestRisk || "UNKNOWN";
  const riskMeta = getRiskMeta(risk);

  const availableMinutes = assessment?.availableMinutes;
  const requiredMinutes =
    assessment?.requiredBufferMinutes ?? journey.minimumTransferMinutes;
  const remainingMinutes = assessment?.remainingBufferMinutes;
  const hasAvailable =
    typeof availableMinutes === "number" && Number.isFinite(availableMinutes);
  const hasRemaining =
    typeof remainingMinutes === "number" && Number.isFinite(remainingMinutes);
  const meterPct = computeMeterPercent(availableMinutes, requiredMinutes);

  const dataCertainty =
    assessment?.confidence?.status === "confirmed"
      ? "Confirmed live"
      : assessment?.confidence?.status === "partial"
        ? "Partial live evidence"
        : assessment?.confidence?.status || "Insufficient";

  const hasFeedWarning =
    inboundResult.source !== "live" || outboundResult.source !== "live";

  return (
    <div className="db-stack">
      {/* A. Journey Header */}
      <section className="db-panel" aria-label="Journey header">
        <div className="db-detail-header">
          <div className="db-detail-title-group">
            <button type="button" className="btn btn-sm" onClick={onBack}>
              ← Back
            </button>
            <div>
              <div className="db-detail-route">
                <span>{journey.firstTrainNumber}</span>
                <span className="db-route-arrow" aria-hidden="true">→</span>
                <span className="db-station-chip">
                  {journey.interchangeStationCode}
                </span>
                <span className="db-route-arrow" aria-hidden="true">→</span>
                <span>{journey.connectingTrainNumber}</span>
              </div>
              <div className="db-detail-meta">
                <span className="mono">{journey.journeyDate}</span>
                <span
                  className={`db-monitor-chip ${
                    journey.monitoringStatus === "ACTIVE"
                      ? "is-active"
                      : "is-inactive"
                  }`}
                >
                  <span className="db-monitor-dot" aria-hidden="true" />
                  {journey.monitoringStatus}
                </span>
                <RiskBadge risk={risk} />
                <SubscriptionBadge
                  status={journey.notificationSubscriptionStatus}
                  passengerEmail={journey.passengerEmail}
                />
              </div>
            </div>
          </div>

          <div className="db-detail-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={loadDetails}>
              Re-evaluate
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onEditJourney(journey)}
            >
              Edit
            </button>
            {journey.monitoringStatus !== "ARCHIVED" && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await onTogglePause(journey);
                  await loadDetails();
                }}
              >
                {journey.monitoringStatus === "PAUSED" ? "Resume" : "Pause"}
              </button>
            )}
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => onDeleteJourney(journey.id)}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Email Alert Subscription Panel */}
      <section className="db-panel" aria-label="Email alert subscription">
        <div className="db-panel-header">
          <div className="db-panel-title-wrap">
            <h2 className="db-panel-title">Email Alert Subscription</h2>
            <p className="db-panel-subtitle">
              Journey-specific Amazon SNS email delivery filtered by journey ID.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <SubscriptionBadge
              status={journey.notificationSubscriptionStatus}
              passengerEmail={journey.passengerEmail}
            />
            {journey.passengerEmail ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleSyncSubscription}
                disabled={syncingSub}
              >
                {syncingSub
                  ? "Checking..."
                  : journey.notificationSubscriptionStatus === "FAILED"
                    ? "Retry Subscription"
                    : "Check Status"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onEditJourney(journey)}
              >
                Add Email
              </button>
            )}
          </div>
        </div>
        <div className="db-panel-body db-stack-sm">
          {journey.passengerEmail ? (
            <>
              <div className="db-kv">
                <span className="db-kv-label">Passenger Email</span>
                <span className="db-kv-value mono">{journey.passengerEmail}</span>
              </div>
              {journey.notificationSubscriptionStatus === "PENDING_CONFIRMATION" && (
                <div className="db-inline-note">
                  AWS SNS sent a confirmation email to{" "}
                  <strong>{journey.passengerEmail}</strong>. You must click the
                  confirmation link in your inbox before Fog Mode can deliver alerts
                  for this journey.
                </div>
              )}
              {journey.notificationSubscriptionStatus === "CONFIRMED" && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--db-text-secondary)" }}>
                  Confirmed on Amazon SNS. Only alerts matching journey{" "}
                  <span className="mono">{journey.id}</span> are routed to this email address.
                </p>
              )}
              {journey.notificationSubscriptionStatus === "FAILED" && (
                <div className="field-error">
                  {journey.notificationSubscriptionError ||
                    "Failed to subscribe this email address with Amazon SNS."}
                </div>
              )}
            </>
          ) : (
            <p style={{ margin: 0, fontSize: 13, color: "var(--db-text-secondary)" }}>
              No passenger email is attached to this journey yet. Click{" "}
              <strong>Add Email</strong> (or Edit Journey) to subscribe and receive
              journey-specific risk transition alerts.
            </p>
          )}
          {subNotice && (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--db-text-secondary)" }}>
              {subNotice}
            </p>
          )}
        </div>
      </section>

      {/* B. Primary Risk Assessment — Transfer Buffer Focal Point */}
      <section
        className={`db-assessment-hero tone-${riskMeta.tone}`}
        aria-label="Primary risk assessment"
      >
        <div>
          <div className="db-assessment-kicker">
            <span>Transfer Buffer Assessment</span>
            <RiskBadge risk={risk} />
          </div>
          <p className={`db-buffer-hero-number is-${riskMeta.tone}`}>
            {hasRemaining ? formatMinutesSigned(remainingMinutes) : "—"}
          </p>
          <p className="db-buffer-hero-caption">
            {risk === "UNKNOWN" && !hasAvailable
              ? "Live timing data is currently unavailable. The connection cannot be classified reliably."
              : riskMeta.summary}
          </p>
          <div className="db-assessment-meter-track" aria-hidden="true">
            <div
              className={`db-meter-fill tone-${riskMeta.tone}`}
              style={{ width: `${hasAvailable ? meterPct : 0}%` }}
            />
          </div>
        </div>

        <div className="db-assessment-metrics">
          <div className="db-kv">
            <span className="db-kv-label">Available Time</span>
            <span className="db-kv-value mono">
              {hasAvailable ? formatMinutesPlain(availableMinutes) : "—"}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Minimum Required</span>
            <span className="db-kv-value mono">
              {formatMinutesPlain(requiredMinutes)}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Confidence Level</span>
            <span className="db-kv-value" style={{ textTransform: "capitalize" }}>
              {assessment?.confidence?.level || "None"}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Data Certainty</span>
            <span className="db-kv-value" style={{ textTransform: "capitalize" }}>
              {dataCertainty}
            </span>
          </div>
        </div>
      </section>

      {/* C. Signature Connection Timeline */}
      <ConnectionTimeline
        journey={journey}
        riskAssessment={assessment}
        inboundTrainData={inboundTrain}
        outboundTrainData={outboundTrain}
      />

      {/* D & E. Risk Explanation + Monitoring History */}
      <div className="db-workspace-grid">
        <section className="db-panel" aria-label="Risk evaluation explanation">
          <div className="db-panel-header">
            <div className="db-panel-title-wrap">
              <h2 className="db-panel-title">Risk Decision & Evidence</h2>
              <p className="db-panel-subtitle">
                Why Fog Mode assigned this classification
              </p>
            </div>
            <RiskBadge risk={risk} />
          </div>

          <div className="db-panel-body db-stack-sm">
            {risk === "UNKNOWN" && (
              <div className="db-uncertainty-panel">
                <p className="db-uncertainty-title">
                  Conservative uncertainty classification (UNKNOWN)
                </p>
                <p className="db-uncertainty-text">
                  Fog Mode never treats missing delay values as zero or promotes predicted, stale, or conflicting data to SAFE.
                </p>
              </div>
            )}

            <div>
              <span className="db-kv-label" style={{ display: "block", marginBottom: 6 }}>
                Decision Reasons
              </span>
              {assessment?.reasons?.length ? (
                <ul className="reason-list" style={{ margin: 0 }}>
                  {assessment.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              ) : (
                <p style={{ margin: 0, color: "var(--db-text-muted)", fontSize: 13 }}>
                  No decision evidence recorded yet. Click Re-evaluate to run a fresh check.
                </p>
              )}
            </div>

            <div className="db-feed-summary">
              <div className="db-kv">
                <span className="db-kv-label">Inbound Feed ({journey.firstTrainNumber})</span>
                <span className="db-kv-value" style={{ fontSize: 12.5 }}>
                  {inboundResult.source === "live" ? (
                    <span className="mono">{inboundTrain?.freshness?.state || "FRESH"}</span>
                  ) : inboundResult.source === "schedule" ? (
                    "Schedule fallback (live unavailable)"
                  ) : (
                    "Live feed unavailable"
                  )}
                </span>
                {assessment?.confidence?.inboundTimingType && (
                  <div style={{ marginTop: 4 }}>
                    <TimingBasisBadge type={assessment.confidence.inboundTimingType} />
                  </div>
                )}
              </div>

              <div className="db-kv">
                <span className="db-kv-label">Outbound Feed ({journey.connectingTrainNumber})</span>
                <span className="db-kv-value" style={{ fontSize: 12.5 }}>
                  {outboundResult.source === "live" ? (
                    <span className="mono">{outboundTrain?.freshness?.state || "FRESH"}</span>
                  ) : outboundResult.source === "schedule" ? (
                    "Schedule fallback (live unavailable)"
                  ) : (
                    "Live feed unavailable"
                  )}
                </span>
                {assessment?.confidence?.outboundTimingType && (
                  <div style={{ marginTop: 4 }}>
                    <TimingBasisBadge type={assessment.confidence.outboundTimingType} />
                  </div>
                )}
              </div>
            </div>

            {hasFeedWarning && (
              <p style={{ margin: 0, fontSize: 12, color: "var(--db-text-muted)", lineHeight: 1.5 }}>
                One or both live RailCore feeds could not be retrieved:{" "}
                {inboundResult.source !== "live" ? `${journey.firstTrainNumber} (${inboundResult.error})` : ""}
                {inboundResult.source !== "live" && outboundResult.source !== "live" ? " · " : ""}
                {outboundResult.source !== "live" ? `${journey.connectingTrainNumber} (${outboundResult.error})` : ""}
              </p>
            )}
          </div>
        </section>

        <section className="db-panel" aria-label="Monitoring history">
          <div className="db-panel-header">
            <div className="db-panel-title-wrap">
              <h2 className="db-panel-title">Monitoring History</h2>
              <p className="db-panel-subtitle">Checks, transitions & alert deliveries</p>
            </div>
          </div>

          <div className="db-panel-body db-stack">
            <div className="db-cycle-grid">
              <div className="db-kv">
                <span className="db-kv-label">Last Checked</span>
                <span className="db-kv-value" style={{ fontSize: 12.5 }}>
                  {formatDateTime(journey.lastCheckedAt)}
                </span>
              </div>
              <div className="db-kv">
                <span className="db-kv-label">Check Status</span>
                <span className="db-kv-value mono" style={{ fontSize: 12.5 }}>
                  {journey.lastCheckStatus || "Not checked"}
                </span>
              </div>
            </div>

            {journey.lastCheckError && (
              <div className="field-error">
                Last check error: {journey.lastCheckError}
              </div>
            )}

            <div>
              <span className="db-kv-label" style={{ display: "block", marginBottom: 8 }}>
                Risk Transition Log
              </span>
              {events.length === 0 ? (
                <p style={{ margin: 0, color: "var(--db-text-muted)", fontSize: 12.5 }}>
                  No risk transitions recorded for this journey yet.
                </p>
              ) : (
                <div className="db-stack-sm">
                  {events.map((ev) => (
                    <div key={ev.id} className="activity-item">
                      <div className="db-alert-top">
                        <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                          {ev.previousRisk} → {ev.newRisk}
                        </span>
                        <span className="db-state-code">{ev.direction}</span>
                      </div>
                      {ev.reasons?.[0] && (
                        <div className="db-alert-reason">{ev.reasons[0]}</div>
                      )}
                      <div className="db-alert-time">
                        {formatDateTime(ev.detectedAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <span className="db-kv-label" style={{ display: "block", marginBottom: 8 }}>
                Notification Deliveries
              </span>
              {notifications.length === 0 ? (
                <p style={{ margin: 0, color: "var(--db-text-muted)", fontSize: 12.5 }}>
                  No alerts dispatched for this journey yet.
                </p>
              ) : (
                <div className="db-stack-sm">
                  {notifications.map((n) => {
                    const typeMeta = NOTIFICATION_TYPE_META[n.type] || {
                      label: n.type,
                      tone: "unknown",
                    };
                    const statusTone =
                      n.status === "SENT"
                        ? "tone-safe"
                        : n.status === "FAILED"
                          ? "tone-missed"
                          : "tone-at_risk";
                    return (
                      <div key={n.id} className="activity-item">
                        <div className="db-alert-top">
                          <span className={`badge tone-${typeMeta.tone}`}>
                            {typeMeta.label}
                          </span>
                          <span className={`badge ${statusTone}`}>{n.status}</span>
                        </div>
                        <div className="db-alert-time">
                          {n.sentAt
                            ? `Delivered ${formatDateTime(n.sentAt)}`
                            : `Recorded ${formatDateTime(n.eventTimestamp)}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

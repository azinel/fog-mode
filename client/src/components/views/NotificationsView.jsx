import { useState } from "react";
import {
  formatDateTime,
  formatRelativeTime,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { ArrowRightIcon, BellIcon, TrainIcon } from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";

function getMonitorStatusLabel(monitoringStatus, healthStatus, apiErrors) {
  if (apiErrors?.monitoring || apiErrors?.health || (healthStatus && healthStatus.status !== "ok")) {
    return { label: "Unavailable", detail: "Backend monitoring status unreachable", tone: "unknown" };
  }
  if (monitoringStatus?.cycleInProgress) {
    return { label: "Cycle Running", detail: "Checking active connections now", tone: "ice" };
  }
  if (monitoringStatus?.schedulerMode === "external") {
    return {
      label: "EventBridge Active",
      detail: monitoringStatus?.lastCycleSummary?.finishedAt
        ? `Every 5 min · last ${formatRelativeTime(monitoringStatus.lastCycleSummary.finishedAt)}`
        : "Every 5 minutes via AWS EventBridge",
      tone: "safe",
    };
  }
  if (monitoringStatus?.schedulerRunning) {
    return { label: "Scheduler Active", detail: "Periodic checks running", tone: "safe" };
  }
  return { label: "Manual Mode", detail: "Trigger checks from the top bar", tone: "unknown" };
}

export function NotificationsView({
  notifications,
  journeys = [],
  monitoringStatus = null,
  healthStatus = null,
  apiErrors = {},
  loadError = null,
  onRetryLoad,
  onRetryNotification,
  onNavigate,
}) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [retryingId, setRetryingId] = useState(null);

  const hasFilters = statusFilter !== "ALL" || typeFilter !== "ALL";

  const filtered = loadError
    ? []
    : notifications.filter((item) => {
        if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
        if (typeFilter !== "ALL" && item.type !== typeFilter) return false;
        return true;
      });

  const sentCount = loadError
    ? null
    : notifications.filter((n) => n.status === "SENT").length;
  const failedCount = loadError
    ? null
    : notifications.filter((n) => n.status === "FAILED").length;
  const pendingCount = loadError
    ? null
    : notifications.filter((n) => n.status === "PENDING").length;

  const confirmedSubs = journeys.filter(
    (j) => j.passengerEmail && j.notificationSubscriptionStatus === "CONFIRMED"
  ).length;
  const pendingSubs = journeys.filter(
    (j) => j.passengerEmail && j.notificationSubscriptionStatus === "PENDING_CONFIRMATION"
  ).length;
  const failedSubs = journeys.filter(
    (j) => j.passengerEmail && j.notificationSubscriptionStatus === "FAILED"
  ).length;
  const missingEmailCount = journeys.filter((j) => !j.passengerEmail).length;
  const activeJourneysCount = journeys.filter((j) => j.monitoringStatus === "ACTIVE").length;
  const monitorMeta = getMonitorStatusLabel(monitoringStatus, healthStatus, apiErrors);

  async function handleRetry(id) {
    setRetryingId(id);
    try {
      await onRetryNotification(id);
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <section className="db-panel" aria-label="Notification center">
      <div className="db-panel-header">
        <div className="db-panel-title-wrap">
          <h2 className="db-panel-title">Connection Risk Notifications</h2>
          <p className="db-panel-subtitle">
            Transition-based alerts persisted in DynamoDB with deduplication and bounded delivery retries.
          </p>
        </div>

        <div className="filter-bar">
          <select
            className="select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Filter by notification type"
          >
            <option value="ALL">All Types</option>
            <option value="CONNECTION_AT_RISK">Connection at risk</option>
            <option value="CONNECTION_MISSED">Connection missed</option>
            <option value="CONNECTION_RISK_IMPROVED">Connection risk improved</option>
            <option value="MONITORING_DATA_UNAVAILABLE">
              Monitoring data unavailable
            </option>
          </select>

          <select
            className="select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by delivery status"
          >
            <option value="ALL">All Delivery Statuses</option>
            <option value="SENT">Sent</option>
            <option value="FAILED">Failed</option>
            <option value="PENDING">Pending</option>
          </select>
        </div>
      </div>

      {/* Delivery Summary Strip — shows real counts only (never fabricated) */}
      <div className="db-notif-summary" aria-label="Notification delivery summary">
        <div className="db-notif-stat">
          <span className="db-kv-label">Total Alerts</span>
          <span className="db-notif-stat-value">
            {loadError ? "—" : notifications.length}
          </span>
        </div>
        <div className="db-notif-stat">
          <span className="db-kv-label">Sent</span>
          <span
            className={`db-notif-stat-value ${sentCount > 0 ? "is-safe" : ""}`}
          >
            {loadError ? "—" : sentCount}
          </span>
        </div>
        <div className="db-notif-stat">
          <span className="db-kv-label">Failed</span>
          <span
            className={`db-notif-stat-value ${failedCount > 0 ? "is-missed" : ""}`}
          >
            {loadError ? "—" : failedCount}
          </span>
        </div>
        <div className="db-notif-stat">
          <span className="db-kv-label">Pending</span>
          <span
            className={`db-notif-stat-value ${pendingCount > 0 ? "is-risk" : ""}`}
          >
            {loadError ? "—" : pendingCount}
          </span>
        </div>
      </div>

      <div className="db-panel-body-flush">
        {loadError ? (
          <div className="db-state-box" role="alert">
            <span className="db-state-icon is-error" aria-hidden="true">
              <BellIcon size={18} />
            </span>
            <p className="db-state-title">Unable to load notifications</p>
            <p className="db-state-desc">{loadError.message}</p>
            {loadError.code && (
              <span className="db-state-code">
                Code: {loadError.code}
                {loadError.status ? ` · HTTP ${loadError.status}` : ""}
              </span>
            )}
            {onRetryLoad && (
              <button type="button" className="btn btn-sm" onClick={onRetryLoad}>
                Retry
              </button>
            )}
          </div>
        ) : notifications.length === 0 ? (
          <div className="db-empty-hub">
            <div className="db-empty-hero">
              <span className="db-empty-icon" aria-hidden="true">
                <BellIcon size={22} />
              </span>
              <h3 className="db-empty-title">No risk-transition alerts yet</h3>
              <p className="db-empty-desc">
                You are seeing <strong>0 alerts</strong> because no monitored journey has
                changed risk state yet. Fog Mode only notifies passengers when a real
                transition occurs (for example, <strong>Safe → At Risk</strong> or{" "}
                <strong>At Risk → Missed</strong>) — never spamming unchanged checks.
              </p>
              {onNavigate && (
                <button
                  type="button"
                  className="btn btn-primary db-inspect-btn"
                  onClick={() => onNavigate("journeys")}
                >
                  <TrainIcon size={15} />
                  <span>Go to My Journeys</span>
                  <ArrowRightIcon size={15} />
                </button>
              )}
            </div>

            <div className="db-empty-cards">
              <div className="db-empty-card">
                <div className="db-kv-label">Monitoring Status</div>
                <div className="db-empty-card-head">
                  <span className={`badge tone-${monitorMeta.tone}`}>
                    <span className="badge-dot" aria-hidden="true" />
                    {monitorMeta.label}
                  </span>
                </div>
                <p className="db-empty-card-text">
                  {monitorMeta.detail}.{" "}
                  {apiErrors?.journeys
                    ? "Journey count currently unavailable."
                    : `${activeJourneysCount} active journey${activeJourneysCount === 1 ? "" : "s"} currently monitored.`}
                </p>
              </div>

              <div className="db-empty-card">
                <div className="db-kv-label">Email Subscriptions</div>
                <div className="db-empty-sub-stats">
                  <span>
                    <strong>{apiErrors?.journeys ? "—" : confirmedSubs}</strong> Confirmed
                  </span>
                  <span>
                    <strong>{apiErrors?.journeys ? "—" : pendingSubs}</strong> Pending
                  </span>
                  <span>
                    <strong>{apiErrors?.journeys ? "—" : failedSubs}</strong> Failed
                  </span>
                  <span>
                    <strong>{apiErrors?.journeys ? "—" : missingEmailCount}</strong> No Email
                  </span>
                </div>
                <p className="db-empty-card-text">
                  AWS SNS sends a confirmation email when you add an address. Confirm the
                  link in your inbox before journey-specific alerts can be delivered.
                </p>
              </div>
            </div>

            <div className="db-empty-steps" aria-label="How alerts are triggered">
              <div className="db-empty-step">
                <span className="db-empty-step-num">01</span>
                <div>
                  <strong>Attach &amp; confirm email</strong>
                  <p>
                    Add a passenger email in My Journeys and click the AWS SNS confirmation link.
                  </p>
                </div>
              </div>
              <div className="db-empty-step">
                <span className="db-empty-step-num">02</span>
                <div>
                  <strong>Automatic 5-min checks</strong>
                  <p>
                    EventBridge evaluates live RailCore timings and computes transfer buffer risk.
                  </p>
                </div>
              </div>
              <div className="db-empty-step">
                <span className="db-empty-step-num">03</span>
                <div>
                  <strong>Alert on risk transitions</strong>
                  <p>
                    Alerts appear here and go only to the matching journey&apos;s confirmed inbox.
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="db-state-box">
            <span className="db-state-icon" aria-hidden="true">
              <BellIcon size={18} />
            </span>
            <p className="db-state-title">No notifications match your filters</p>
            <p className="db-state-desc">
              Try adjusting the notification type or delivery status filter.
            </p>
            {hasFilters && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setStatusFilter("ALL");
                  setTypeFilter("ALL");
                }}
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div>
            {filtered.map((item) => {
              const typeMeta = NOTIFICATION_TYPE_META[item.type] || {
                label: item.type,
                tone: "unknown",
              };
              const statusTone =
                item.status === "SENT"
                  ? "tone-safe"
                  : item.status === "FAILED"
                    ? "tone-missed"
                    : "tone-at_risk";

              return (
                <article
                  key={item.id}
                  className={`db-notif-row ${item.status === "FAILED" ? "is-failed" : ""}`}
                >
                  <div className="db-notif-head">
                    <div className="db-notif-badges">
                      <span className={`badge tone-${typeMeta.tone}`}>
                        {typeMeta.label}
                      </span>
                      <RiskBadge risk={item.riskLevel} />
                      <span className={`badge ${statusTone}`}>{item.status}</span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className="db-state-code">
                        Attempts: {item.attemptCount}
                      </span>
                      {item.status !== "SENT" && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleRetry(item.id)}
                          disabled={retryingId === item.id}
                        >
                          {retryingId === item.id ? "Retrying..." : "Retry Delivery"}
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="db-notif-msg">{item.message}</p>

                  <div className="db-notif-meta">
                    <span>
                      Route:{" "}
                      <strong className="mono">
                        {item.firstTrainNumber} → {item.connectingTrainNumber}
                      </strong>{" "}
                      at <strong className="mono">{item.interchangeStationCode}</strong>
                    </span>
                    {item.previousRisk && item.riskLevel && (
                      <span>
                        Transition:{" "}
                        <strong className="mono">
                          {item.previousRisk} → {item.riskLevel}
                        </strong>
                      </span>
                    )}
                    <span>Detected: {formatDateTime(item.eventTimestamp)}</span>
                    {item.sentAt && <span>Sent: {formatDateTime(item.sentAt)}</span>}
                  </div>

                  {item.lastError && (
                    <div className="field-error">Error: {item.lastError}</div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      {!loadError && notifications.length > 0 && (
        <div className="db-panel-footer">
          <span>
            Showing <strong>{filtered.length}</strong> of{" "}
            <strong>{notifications.length}</strong> notification
            {notifications.length === 1 ? "" : "s"}
          </span>
          <span>Transition alerts with bounded delivery retries</span>
        </div>
      )}
    </section>
  );
}

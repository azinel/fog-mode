import { useState } from "react";
import {
  formatDateTime,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { BellIcon } from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";

export function NotificationsView({
  notifications,
  loadError = null,
  onRetryLoad,
  onRetryNotification,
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

      {/* Delivery Summary Strip — shows — instead of false 0 on API failure */}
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
        ) : filtered.length === 0 ? (
          <div className="db-state-box">
            <span className="db-state-icon" aria-hidden="true">
              <BellIcon size={18} />
            </span>
            <p className="db-state-title">
              {notifications.length === 0
                ? "No notifications generated yet"
                : "No notifications match your filters"}
            </p>
            <p className="db-state-desc">
              {notifications.length === 0
                ? "Alerts are created automatically when a monitored connection transitions between risk states."
                : "Try adjusting the notification type or delivery status filter."}
            </p>
            {hasFilters && notifications.length > 0 && (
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

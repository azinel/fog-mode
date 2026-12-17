import { useState } from "react";
import {
  formatDateTime,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { RiskBadge } from "../ui/RiskBadge.jsx";

export function NotificationsView({ notifications, onRetryNotification }) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [retryingId, setRetryingId] = useState(null);

  const filtered = notifications.filter((item) => {
    if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
    if (typeFilter !== "ALL" && item.type !== typeFilter) return false;
    return true;
  });

  async function handleRetry(id) {
    setRetryingId(id);
    try {
      await onRetryNotification(id);
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <section className="panel" aria-label="Notification center">
      <div className="panel-header" style={{ flexWrap: "wrap" }}>
        <div>
          <h2 className="panel-title">Connection Risk Notifications</h2>
          <p className="page-context" style={{ marginTop: 2 }}>
            Alerts generated from persisted monitoring transitions. Duplicate alerts and unchanged risk states are suppressed.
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

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: 0 }}>
            {notifications.length === 0
              ? "No notifications have been generated yet."
              : "No notifications match the selected filters."}
          </p>
        </div>
      ) : (
        <div className="activity-list">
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
              <article key={item.id} className="activity-item" style={{ padding: 16 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className={`badge tone-${typeMeta.tone}`}>
                      {typeMeta.label}
                    </span>
                    <RiskBadge risk={item.riskLevel} />
                    <span className={`badge ${statusTone}`}>{item.status}</span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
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

                <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-primary)" }}>
                  {item.message}
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: 16,
                    flexWrap: "wrap",
                    fontSize: 12,
                    color: "var(--text-secondary)",
                  }}
                >
                  <span>
                    Trains:{" "}
                    <strong className="mono">
                      {item.firstTrainNumber} → {item.connectingTrainNumber}
                    </strong>
                  </span>
                  <span>
                    Interchange:{" "}
                    <strong className="mono">{item.interchangeStationCode}</strong>
                  </span>
                  <span>Event: {formatDateTime(item.eventTimestamp)}</span>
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
    </section>
  );
}

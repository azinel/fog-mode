import {
  formatMinutesSigned,
  formatRelativeTime,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { FrostIcon, TrainIcon, WinterRailHeroArt } from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";

export function DashboardView({
  journeys,
  notifications,
  monitoringStatus,
  healthStatus,
  onAddJourney,
  onOpenJourney,
  onNavigate,
}) {
  const activeJourneys = journeys.filter((j) => j.monitoringStatus === "ACTIVE");
  const atRiskCount = activeJourneys.filter(
    (j) => j.latestRisk === "AT_RISK"
  ).length;
  const missedCount = activeJourneys.filter(
    (j) => j.latestRisk === "MISSED"
  ).length;

  const recentNotifications = notifications.slice(0, 5);

  return (
    <>
      <section className="hero-banner" aria-label="Monitoring summary">
        <div className="hero-copy">
          <div className="hero-kicker">
            <FrostIcon size={13} />
            <span>Winter Disruption Intelligence</span>
          </div>
          <h2 className="hero-title">
            Monitor tight rail transfers before fog delays compound.
          </h2>
          <p className="hero-subtitle">
            Track scheduled, predicted, estimated, and confirmed-live connection buffers across Indian Railways interchanges.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onAddJourney}
            >
              + Add Journey
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onNavigate("journeys")}
            >
              Manage All Journeys
            </button>
          </div>
        </div>
        <div className="hero-art">
          <WinterRailHeroArt />
        </div>
      </section>

      <section className="kpi-grid" aria-label="Key metrics">
        <div className="kpi-card">
          <span className="kpi-label">Active Journeys</span>
          <span className="kpi-value mono">{activeJourneys.length}</span>
          <span className="kpi-sub">
            {journeys.length} total tracked connections
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">At-Risk Connections</span>
          <span
            className="kpi-value mono"
            style={{ color: atRiskCount > 0 ? "var(--risk-at-risk-text)" : undefined }}
          >
            {atRiskCount}
          </span>
          <span className="kpi-sub">Insufficient transfer buffer</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Missed Connections</span>
          <span
            className="kpi-value mono"
            style={{ color: missedCount > 0 ? "var(--risk-missed-text)" : undefined }}
          >
            {missedCount}
          </span>
          <span className="kpi-sub">Impossible transfer or cancelled</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">Monitoring Health</span>
          <span className="kpi-value" style={{ fontSize: 18 }}>
            {healthStatus?.status === "ok"
              ? monitoringStatus?.schedulerRunning
                ? "Scheduler Active"
                : "Ready (Manual)"
              : "Unavailable"}
          </span>
          <span className="kpi-sub">
            {monitoringStatus?.lastCycleSummary?.finishedAt
              ? `Last run ${formatRelativeTime(
                  monitoringStatus.lastCycleSummary.finishedAt
                )}`
              : "No monitoring cycle run yet"}
          </span>
        </div>
      </section>

      <div className="dashboard-split">
        <section className="panel" aria-label="Active monitored journeys">
          <div className="panel-header">
            <h3 className="panel-title">Active Monitored Journeys</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onAddJourney}
            >
              + Add Journey
            </button>
          </div>

          {activeJourneys.length === 0 ? (
            <div className="empty-state">
              <p style={{ margin: "0 0 10px" }}>
                No active journeys are currently monitored.
              </p>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onAddJourney}
              >
                Add your first connection
              </button>
            </div>
          ) : (
            <div className="journey-grid">
              {activeJourneys.map((journey) => {
                const risk = journey.latestRisk || "UNKNOWN";
                const remaining =
                  journey.latestRiskAssessment?.remainingBufferMinutes;

                return (
                  <article key={journey.id} className="journey-card">
                    <div className="journey-card-top">
                      <div>
                        <div className="train-pair">
                          <TrainIcon size={15} />
                          <span>{journey.firstTrainNumber}</span>
                          <span style={{ color: "var(--text-muted)" }}>→</span>
                          <span>{journey.connectingTrainNumber}</span>
                        </div>
                        <div style={{ marginTop: 6, display: "flex", gap: 6, alignItems: "center" }}>
                          <span className="interchange-chip">
                            {journey.interchangeStationCode}
                          </span>
                          <span className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                            {journey.journeyDate}
                          </span>
                        </div>
                      </div>
                      <RiskBadge risk={risk} />
                    </div>

                    <div className="journey-meta-row">
                      <div>
                        <span className="meta-label">Remaining Buffer</span>
                        <span className="meta-value mono">
                          {formatMinutesSigned(remaining)}
                        </span>
                      </div>
                      <div>
                        <span className="meta-label">Last Checked</span>
                        <span className="meta-value">
                          {formatRelativeTime(journey.lastCheckedAt)}
                        </span>
                      </div>
                    </div>

                    <div className="journey-card-actions">
                      <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        Min buffer: {journey.minimumTransferMinutes}m
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onOpenJourney(journey.id)}
                      >
                        Inspect Timeline
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel" aria-label="Recent notifications">
          <div className="panel-header">
            <h3 className="panel-title">Recent Notifications</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onNavigate("notifications")}
            >
              View All
            </button>
          </div>

          {recentNotifications.length === 0 ? (
            <div className="empty-state" style={{ padding: "24px 16px" }}>
              <p style={{ margin: 0 }}>
                No risk transitions detected yet. Alerts appear here when a monitored connection changes status.
              </p>
            </div>
          ) : (
            <div className="activity-list">
              {recentNotifications.map((item) => {
                const typeMeta = NOTIFICATION_TYPE_META[item.type] || {
                  label: item.type,
                  tone: "unknown",
                };
                return (
                  <article key={item.id} className="activity-item">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span className={`badge tone-${typeMeta.tone}`}>
                        {typeMeta.label}
                      </span>
                      <span
                        className="mono"
                        style={{ fontSize: 11, color: "var(--text-muted)" }}
                      >
                        {item.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--text-primary)" }}>
                      <span className="mono">
                        {item.firstTrainNumber} → {item.connectingTrainNumber}
                      </span>{" "}
                      at <span className="mono">{item.interchangeStationCode}</span>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      {item.reasons?.[0] || item.message}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {formatRelativeTime(item.eventTimestamp)}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

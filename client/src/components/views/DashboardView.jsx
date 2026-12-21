import {
  formatMinutesSigned,
  formatRelativeTime,
  getRiskMeta,
  NOTIFICATION_TYPE_META,
} from "../../utils/formatters.js";
import { ArrowRightIcon, BellIcon, TrainIcon } from "../icons/RailIcons.jsx";
import { DEMO_JOURNEYS } from "../../constants/demoJourneys.js";
import { RiskBadge } from "../ui/RiskBadge.jsx";

const RISK_SORT_WEIGHT = {
  MISSED: 0,
  AT_RISK: 1,
  UNKNOWN: 2,
  SAFE: 3,
};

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

function getFreshnessLabel(journey) {
  const confidence = journey.latestRiskAssessment?.confidence;
  if (!confidence) {
    return journey.lastCheckedAt ? "Status recorded" : "Awaiting first check";
  }
  if (confidence.isStale) {
    return "Stale feed";
  }
  if (confidence.hasConflicts) {
    return "Timing conflict";
  }
  if (
    confidence.inboundTimingType === "confirmed_live" &&
    confidence.outboundTimingType === "confirmed_live"
  ) {
    return "Confirmed live";
  }
  if (
    confidence.inboundTimingType === "predicted" ||
    confidence.outboundTimingType === "predicted"
  ) {
    return "Includes predicted timing";
  }
  if (
    confidence.inboundTimingType === "scheduled" ||
    confidence.outboundTimingType === "scheduled"
  ) {
    return "Scheduled only";
  }
  return "Partial feed";
}

function getMonitorSummary(monitoringStatus, healthStatus, apiErrors) {
  if (apiErrors?.monitoring || apiErrors?.health || !healthStatus || healthStatus.status !== "ok") {
    return {
      value: "Unavailable",
      toneClass: "is-muted",
      sub: apiErrors?.monitoring?.message || apiErrors?.health?.message || "Cannot reach monitoring service",
    };
  }
  if (monitoringStatus?.cycleInProgress) {
    return {
      value: "Cycle Running",
      toneClass: "is-ice",
      sub: "Evaluating active connections now",
    };
  }
  if (monitoringStatus?.schedulerMode === "external") {
    return {
      value: "EventBridge",
      toneClass: "",
      sub: monitoringStatus?.lastCycleSummary?.finishedAt
        ? `Last cycle ${formatRelativeTime(monitoringStatus.lastCycleSummary.finishedAt)}`
        : "External scheduler configured",
    };
  }
  if (monitoringStatus?.schedulerRunning) {
    return {
      value: "Scheduler Active",
      toneClass: "",
      sub: monitoringStatus?.lastCycleSummary?.finishedAt
        ? `Last cycle ${formatRelativeTime(monitoringStatus.lastCycleSummary.finishedAt)}`
        : "Periodic monitoring enabled",
    };
  }
  return {
    value: "Manual Mode",
    toneClass: "",
    sub: monitoringStatus?.lastCycleSummary?.finishedAt
      ? `Last cycle ${formatRelativeTime(monitoringStatus.lastCycleSummary.finishedAt)}`
      : "No monitoring cycle run yet",
  };
}

export function DashboardView({
  journeys,
  notifications,
  monitoringStatus,
  healthStatus,
  apiErrors = {},
  onRefresh,
  onAddJourney,
  onOpenJourney,
  onOpenDemo,
  onNavigate,
}) {
  const journeysUnavailable = Boolean(apiErrors.journeys);
  const notificationsUnavailable = Boolean(apiErrors.notifications);
  const monitoringUnavailable = Boolean(apiErrors.monitoring);

  const activeJourneys = journeysUnavailable
    ? []
    : journeys
        .filter((j) => j.monitoringStatus === "ACTIVE")
        .sort((a, b) => {
          const wa = RISK_SORT_WEIGHT[a.latestRisk || "UNKNOWN"] ?? 2;
          const wb = RISK_SORT_WEIGHT[b.latestRisk || "UNKNOWN"] ?? 2;
          return wa - wb;
        });

  const atRiskCount = activeJourneys.filter((j) => j.latestRisk === "AT_RISK").length;
  const missedCount = activeJourneys.filter((j) => j.latestRisk === "MISSED").length;
  const recentNotifications = notificationsUnavailable ? [] : notifications.slice(0, 5);
  const lastCycle = monitoringStatus?.lastCycleSummary || null;
  const monitorSummary = getMonitorSummary(monitoringStatus, healthStatus, apiErrors);

  return (
    <div className="db-stack">
      {/* Primary Summary Strip — never displays false zero when an API call failed */}
      <section className="db-summary-strip" aria-label="Connection intelligence summary">
        <div className="db-summary-cell">
          <span className="db-summary-label">Active Journeys</span>
          <span className={`db-summary-value ${journeysUnavailable ? "is-muted" : ""}`}>
            {journeysUnavailable ? "—" : activeJourneys.length}
          </span>
          <span className="db-summary-sub">
            {journeysUnavailable
              ? "API unavailable"
              : `${journeys.length} total saved connection${journeys.length === 1 ? "" : "s"}`}
          </span>
        </div>

        <div className="db-summary-cell">
          <span className="db-summary-label">At-Risk Connections</span>
          <span
            className={`db-summary-value ${
              journeysUnavailable ? "is-muted" : atRiskCount > 0 ? "is-risk" : ""
            }`}
          >
            {journeysUnavailable ? "—" : atRiskCount}
          </span>
          <span className="db-summary-sub">
            {journeysUnavailable ? "API unavailable" : "Below required buffer margin"}
          </span>
        </div>

        <div className="db-summary-cell">
          <span className="db-summary-label">Missed Connections</span>
          <span
            className={`db-summary-value ${
              journeysUnavailable ? "is-muted" : missedCount > 0 ? "is-missed" : ""
            }`}
          >
            {journeysUnavailable ? "—" : missedCount}
          </span>
          <span className="db-summary-sub">
            {journeysUnavailable ? "API unavailable" : "Impossible transfer or cancelled"}
          </span>
        </div>

        <div className="db-summary-cell">
          <span className="db-summary-label">Monitoring Status</span>
          <span className={`db-summary-value db-summary-value-text ${monitorSummary.toneClass}`}>
            {monitorSummary.value}
          </span>
          <span className="db-summary-sub">{monitorSummary.sub}</span>
        </div>
      </section>

      <div className="db-workspace-grid">
        {/* Main Section: Active Connections */}
        <section className="db-panel" aria-label="Active connections">
          <div className="db-panel-header">
            <div className="db-panel-title-wrap">
              <h2 className="db-panel-title">Active Connections</h2>
              <p className="db-panel-subtitle">
                Prioritized by risk severity — missed and at-risk transfers appear first.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onNavigate("journeys")}
              >
                Manage All
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onAddJourney}
              >
                + Add Journey
              </button>
            </div>
          </div>

          <div className="db-panel-body-flush">
            {journeysUnavailable ? (
              <div className="db-state-box" role="alert">
                <span className="db-state-icon is-error" aria-hidden="true">
                  <TrainIcon size={18} />
                </span>
                <p className="db-state-title">Unable to load monitored connections</p>
                <p className="db-state-desc">{apiErrors.journeys.message}</p>
                {apiErrors.journeys.code && (
                  <span className="db-state-code">
                    Code: {apiErrors.journeys.code}
                    {apiErrors.journeys.status ? ` · HTTP ${apiErrors.journeys.status}` : ""}
                  </span>
                )}
                {onRefresh && (
                  <button type="button" className="btn btn-sm" onClick={onRefresh}>
                    Retry Connection
                  </button>
                )}
              </div>
            ) : activeJourneys.length === 0 ? (
              <div className="db-state-box">
                <span className="db-state-icon" aria-hidden="true">
                  <TrainIcon size={18} />
                </span>
                <p className="db-state-title">No active journeys monitored yet</p>
                <p className="db-state-desc">
                  Add a connecting train pair and minimum transfer buffer to start tracking live delay risk and receiving transition alerts.
                </p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={onAddJourney}
                >
                  + Add Journey
                </button>
              </div>
            ) : (
              <div className="db-conn-list">
                {activeJourneys.map((journey) => {
                  const risk = journey.latestRisk || "UNKNOWN";
                  const riskMeta = getRiskMeta(risk);
                  const assessment = journey.latestRiskAssessment;
                  const available = assessment?.availableMinutes;
                  const remaining = assessment?.remainingBufferMinutes;
                  const required =
                    assessment?.requiredBufferMinutes ?? journey.minimumTransferMinutes;
                  const meterPct = computeMeterPercent(available, required);
                  const hasRemaining =
                    typeof remaining === "number" && Number.isFinite(remaining);

                  return (
                    <article
                      key={journey.id}
                      className={`db-conn-row is-${riskMeta.tone}`}
                    >
                      <div>
                        <div className="db-route-line">
                          <TrainIcon size={14} />
                          <span>{journey.firstTrainNumber}</span>
                          <span className="db-route-arrow" aria-hidden="true">→</span>
                          <span className="db-station-chip">
                            {journey.interchangeStationCode}
                          </span>
                          <span className="db-route-arrow" aria-hidden="true">→</span>
                          <span>{journey.connectingTrainNumber}</span>
                        </div>
                        <div className="db-route-meta">
                          <span className="mono">{journey.journeyDate}</span>
                          <RiskBadge risk={risk} />
                        </div>
                      </div>

                      <div className="db-buffer-cell">
                        <div className="db-buffer-nums">
                          <span className={`db-buffer-main tone-${riskMeta.tone}`}>
                            {hasRemaining ? formatMinutesSigned(remaining) : "—"}
                          </span>
                          <span className="db-buffer-req">
                            Min {required}m
                          </span>
                        </div>
                        <div className="db-meter-track" aria-hidden="true">
                          <div
                            className={`db-meter-fill tone-${riskMeta.tone}`}
                            style={{ width: `${hasRemaining ? meterPct : 0}%` }}
                          />
                        </div>
                        <span className="db-alert-time">
                          {hasRemaining
                            ? "Remaining transfer margin"
                            : "Awaiting live timing data"}
                        </span>
                      </div>

                      <div className="db-fresh-cell">
                        <span>{formatRelativeTime(journey.lastCheckedAt)}</span>
                        <span className="db-alert-time">
                          {getFreshnessLabel(journey)}
                        </span>
                      </div>

                      <div className="db-conn-actions">
                        <button
                          type="button"
                          className="btn btn-primary db-inspect-btn"
                          onClick={() => onOpenJourney(journey.id)}
                        >
                          <span>Inspect Journey</span>
                          <ArrowRightIcon size={15} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
          {!journeysUnavailable && activeJourneys.length > 0 && (
            <div className="db-panel-footer">
              <span>
                Showing <strong>{activeJourneys.length}</strong> active connection
                {activeJourneys.length === 1 ? "" : "s"} · Sorted by risk severity
              </span>
              {journeys.length > activeJourneys.length && (
                <span>
                  {journeys.length - activeJourneys.length} paused or archived
                </span>
              )}
            </div>
          )}
        </section>

        {/* Secondary Rail: Recent Notifications + Latest Monitoring Cycle */}
        <div className="db-rail">
          <section className="db-panel db-panel-grow" aria-label="Recent notifications">
            <div className="db-panel-header">
              <div className="db-panel-title-wrap">
                <h2 className="db-panel-title">Recent Notifications</h2>
                <p className="db-panel-subtitle">Latest risk transition alerts</p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onNavigate("notifications")}
              >
                View All
              </button>
            </div>

            <div className="db-panel-body-flush">
              {notificationsUnavailable ? (
                <div className="db-state-box" style={{ padding: "24px 18px" }} role="alert">
                  <p className="db-state-title">Notifications unavailable</p>
                  <p className="db-state-desc">{apiErrors.notifications.message}</p>
                </div>
              ) : recentNotifications.length === 0 ? (
                <div className="db-state-box" style={{ padding: "28px 18px" }}>
                  <span className="db-state-icon" aria-hidden="true">
                    <BellIcon size={17} />
                  </span>
                  <p className="db-state-title">No transition alerts yet</p>
                  <p className="db-state-desc">
                    Alerts appear when a monitored journey shifts between risk states.
                  </p>
                </div>
              ) : (
                <div className="db-alert-list">
                  {recentNotifications.map((item) => {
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
                      <article key={item.id} className="db-alert-item">
                        <div className="db-alert-top">
                          <span className={`badge tone-${typeMeta.tone}`}>
                            {typeMeta.label}
                          </span>
                          <span className={`badge ${statusTone}`}>
                            {item.status}
                          </span>
                        </div>
                        <div className="db-alert-route">
                          <span className="mono">{item.firstTrainNumber} → {item.connectingTrainNumber}</span>{" "}
                          <span style={{ color: "var(--db-text-muted)" }}>at</span>{" "}
                          <span className="mono">{item.interchangeStationCode}</span>
                        </div>
                        <div className="db-alert-reason">
                          {item.previousRisk && item.riskLevel ? (
                            <span className="mono" style={{ color: "var(--db-text-primary)" }}>
                              {item.previousRisk} → {item.riskLevel} ·{" "}
                            </span>
                          ) : null}
                          {item.reasons?.[0] || item.message}
                        </div>
                        <div className="db-alert-time">
                          {formatRelativeTime(item.eventTimestamp)}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
            {!notificationsUnavailable && recentNotifications.length > 0 && (
              <div className="db-panel-footer">
                <span>
                  Latest <strong>{recentNotifications.length}</strong> of{" "}
                  <strong>{notifications.length}</strong> alert
                  {notifications.length === 1 ? "" : "s"}
                </span>
              </div>
            )}
          </section>

          <section className="db-panel" aria-label="Monitoring activity">
            <div className="db-panel-header">
              <div className="db-panel-title-wrap">
                <h2 className="db-panel-title">Monitoring Activity</h2>
                <p className="db-panel-subtitle">Latest cycle telemetry</p>
              </div>
            </div>

            <div className="db-panel-body">
              {monitoringUnavailable ? (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--db-text-secondary)" }}>
                  Monitoring status unavailable: {apiErrors.monitoring.message}
                </p>
              ) : !lastCycle ? (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--db-text-secondary)", lineHeight: 1.5 }}>
                  No cycle summary recorded in this API instance yet. Use{" "}
                  <strong style={{ color: "var(--db-text-primary)" }}>Run Monitoring Check</strong> to trigger an immediate evaluation.
                </p>
              ) : (
                <div className="db-cycle-grid">
                  <div className="db-kv">
                    <span className="db-kv-label">Outcome</span>
                    <span className="db-kv-value mono">{lastCycle.status}</span>
                  </div>
                  <div className="db-kv">
                    <span className="db-kv-label">Trigger</span>
                    <span className="db-kv-value mono">{lastCycle.trigger || "—"}</span>
                  </div>
                  <div className="db-kv">
                    <span className="db-kv-label">Checked</span>
                    <span className="db-kv-value mono">
                      {lastCycle.checkedCount ?? "—"} / {lastCycle.totalActive ?? "—"}
                    </span>
                  </div>
                  <div className="db-kv">
                    <span className="db-kv-label">Transitions</span>
                    <span className="db-kv-value mono">
                      {lastCycle.transitionCount ?? "—"}
                    </span>
                  </div>
                  <div className="db-kv">
                    <span className="db-kv-label">Failed Checks</span>
                    <span
                      className="db-kv-value mono"
                      style={{
                        color:
                          lastCycle.failedCount > 0 ? "var(--db-missed-text)" : undefined,
                      }}
                    >
                      {lastCycle.failedCount ?? "—"}
                    </span>
                  </div>
                  <div className="db-kv">
                    <span className="db-kv-label">Finished</span>
                    <span className="db-kv-value">
                      {formatRelativeTime(lastCycle.finishedAt)}
                    </span>
                  </div>
                </div>
              )}
            </div>
            {!monitoringUnavailable && lastCycle && (
              <div className="db-panel-footer">
                <span>
                  Last cycle <strong>{formatRelativeTime(lastCycle.finishedAt)}</strong>
                </span>
                <span className="mono">{lastCycle.trigger || "manual"}</span>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Clearly Separated Simulated / Demo Scenarios — never persisted or monitored */}
      <section className="db-panel db-demo-section" aria-label="Simulated demo scenarios">
        <div className="db-panel-header">
          <div className="db-panel-title-wrap">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="db-panel-title">Demo Scenarios</h2>
              <span className="db-demo-pill">SIMULATED / DEMO</span>
            </div>
            <p className="db-panel-subtitle">
              Sample journeys illustrating all four risk classifications using simulated
              normalized train data. Not live RailCore data; never saved to DynamoDB,
              monitored by EventBridge, or emailed via SNS.
            </p>
          </div>
        </div>

        <div className="db-panel-body">
          <div className="db-demo-grid">
            {DEMO_JOURNEYS.map((demo) => {
              const riskMeta = getRiskMeta(demo.latestRisk);
              const assessment = demo.latestRiskAssessment;
              const remaining = assessment?.remainingBufferMinutes;
              const required = assessment?.requiredBufferMinutes ?? demo.minimumTransferMinutes;
              const available = assessment?.availableMinutes;
              const hasRemaining = typeof remaining === "number" && Number.isFinite(remaining);
              const meterPct = computeMeterPercent(available, required);

              return (
                <article
                  key={demo.id}
                  className={`db-demo-card is-${riskMeta.tone}`}
                >
                  <div className="db-demo-card-top">
                    <span className="db-demo-pill">SIMULATED</span>
                    <RiskBadge risk={demo.latestRisk} />
                  </div>

                  <div className="db-route-line" style={{ fontSize: 13.5 }}>
                    <span>{demo.firstTrainNumber}</span>
                    <span className="db-route-arrow" aria-hidden="true">→</span>
                    <span className="db-station-chip">
                      {demo.interchangeStationCode}
                    </span>
                    <span className="db-route-arrow" aria-hidden="true">→</span>
                    <span>{demo.connectingTrainNumber}</span>
                  </div>

                  <p className="db-demo-summary">{demo.scenarioSummary}</p>

                  <div className="db-buffer-cell">
                    <div className="db-buffer-nums">
                      <span className={`db-buffer-main tone-${riskMeta.tone}`}>
                        {demo.latestRisk === "UNKNOWN"
                          ? "Unconfirmed"
                          : hasRemaining
                            ? formatMinutesSigned(remaining)
                            : "—"}
                      </span>
                      <span className="db-buffer-req">Min {required}m</span>
                    </div>
                    <div className="db-meter-track" aria-hidden="true">
                      <div
                        className={`db-meter-fill tone-${riskMeta.tone}`}
                        style={{
                          width: `${demo.latestRisk === "UNKNOWN" ? 0 : hasRemaining ? meterPct : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="db-demo-card-footer">
                    <button
                      type="button"
                      className="btn btn-primary db-inspect-btn db-inspect-btn-full"
                      onClick={() => onOpenDemo?.(demo.id)}
                    >
                      <span>Inspect Journey</span>
                      <ArrowRightIcon size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="db-panel-footer">
          <span>
            <strong>4 simulated scenarios</strong> · Isolated from real passenger journeys &amp; KPI counts
          </span>
          <span>No emails or EventBridge checks triggered</span>
        </div>
      </section>
    </div>
  );
}

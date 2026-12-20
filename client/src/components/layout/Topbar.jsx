import { MenuIcon } from "../icons/RailIcons.jsx";
import { formatRelativeTime } from "../../utils/formatters.js";

function getMonitoringModeLabel(monitoringStatus, monitoringError) {
  if (monitoringError || !monitoringStatus) {
    return { label: "Monitoring Unavailable", tone: "unknown" };
  }
  if (monitoringStatus.cycleInProgress) {
    return { label: "Cycle Running", tone: "ice" };
  }
  if (monitoringStatus.schedulerMode === "external") {
    return { label: "Scheduled (EventBridge)", tone: "neutral" };
  }
  if (monitoringStatus.schedulerRunning) {
    return { label: "Local Scheduler Active", tone: "safe" };
  }
  if (monitoringStatus.enabled) {
    return { label: "Monitoring Enabled", tone: "safe" };
  }
  return { label: "Manual Check Mode", tone: "unknown" };
}

export function Topbar({
  title,
  subtitle,
  monitoringStatus,
  healthStatus,
  healthError,
  monitoringError,
  runningCycle,
  refreshing,
  onRunCycle,
  onRefresh,
  onOpenMobileMenu,
}) {
  const isCycleActive = monitoringStatus?.cycleInProgress || runningCycle;
  const apiOnline = healthStatus?.status === "ok" && !healthError;
  const monitorMeta = getMonitoringModeLabel(monitoringStatus, monitoringError);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <MenuIcon size={18} />
        </button>
        <div>
          <h1 className="page-heading">{title}</h1>
          <p className="page-context">{subtitle}</p>
        </div>
      </div>

      <div className="topbar-actions">
        <div className="db-status-group topbar-status-badge">
          <span
            className={`db-status-pill ${apiOnline ? "tone-safe" : "tone-missed"}`}
            title={
              healthError
                ? healthError.message
                : apiOnline
                  ? "Backend API reachable"
                  : "Backend health unavailable"
            }
          >
            <span className="db-status-dot" aria-hidden="true" />
            {apiOnline ? "API Online" : "API Unreachable"}
          </span>

          <span
            className={`db-status-pill tone-${monitorMeta.tone}`}
            title={
              monitoringStatus?.lastCycleSummary?.finishedAt
                ? `Last cycle: ${formatRelativeTime(
                    monitoringStatus.lastCycleSummary.finishedAt
                  )}`
                : monitoringError?.message || "Monitoring scheduler status"
            }
          >
            <span className="db-status-dot" aria-hidden="true" />
            {monitorMeta.label}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onRefresh}
          disabled={refreshing}
        >
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onRunCycle}
          disabled={isCycleActive}
        >
          {isCycleActive ? "Checking..." : "Run Monitoring Check"}
        </button>
      </div>
    </header>
  );
}

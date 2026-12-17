import { MenuIcon } from "../icons/RailIcons.jsx";
import { formatRelativeTime } from "../../utils/formatters.js";

export function Topbar({
  title,
  subtitle,
  monitoringStatus,
  healthStatus,
  runningCycle,
  onRunCycle,
  onRefresh,
  onOpenMobileMenu,
}) {
  const isCycleActive = monitoringStatus?.cycleInProgress || runningCycle;
  const schedulerLabel = monitoringStatus?.schedulerRunning
    ? "Auto-monitor active"
    : monitoringStatus?.enabled
      ? "Monitor enabled"
      : "Manual check mode";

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
        <span
          className={`badge topbar-status-badge ${
            healthStatus?.status === "ok" ? "tone-safe" : "tone-unknown"
          }`}
          title={
            monitoringStatus?.lastCycleSummary?.finishedAt
              ? `Last cycle: ${formatRelativeTime(
                  monitoringStatus.lastCycleSummary.finishedAt
                )}`
              : "Backend health"
          }
        >
          <span className="badge-dot" aria-hidden="true" />
          {healthStatus?.status === "ok" ? schedulerLabel : "Server status unknown"}
        </span>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onRefresh}
        >
          Refresh
        </button>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onRunCycle}
          disabled={isCycleActive}
        >
          {isCycleActive ? "Checking..." : "Run Check"}
        </button>
      </div>
    </header>
  );
}

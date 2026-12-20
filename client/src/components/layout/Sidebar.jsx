import { BellIcon, FrostIcon, GridIcon, TrainIcon } from "../icons/RailIcons.jsx";
import { HOME_HASH } from "../../utils/routing.js";

export function Sidebar({
  activeView,
  onNavigate,
  mobileOpen,
  onCloseMobile,
  counts,
}) {
  const navItems = [
    { id: "overview", label: "Overview", icon: GridIcon, count: null },
    {
      id: "journeys",
      label: "My Journeys",
      icon: TrainIcon,
      count: counts.activeJourneys,
      alert: false,
    },
    {
      id: "notifications",
      label: "Notifications",
      icon: BellIcon,
      count: counts.failedNotifications || counts.totalNotifications,
      alert: counts.failedNotifications > 0,
    },
  ];

  function handleSelect(viewId) {
    onNavigate(viewId);
    onCloseMobile();
  }

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-overlay"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`sidebar ${mobileOpen ? "open" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar-brand">
          <div className="brand-mark">
            <FrostIcon size={18} />
          </div>
          <div>
            <p className="brand-title">Fog Mode</p>
            <p className="brand-subtitle">Winter Rail Monitor</p>
          </div>
        </div>

        <nav className="nav-list">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeView === item.id ||
              (item.id === "journeys" && activeView === "journey-detail");
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? "active" : ""}`}
                onClick={() => handleSelect(item.id)}
                aria-current={isActive ? "page" : undefined}
              >
                <span className="nav-item-label">
                  <Icon size={16} />
                  <span>{item.label}</span>
                </span>
                {item.count !== null && item.count > 0 && (
                  <span className={`nav-count ${item.alert ? "alert" : ""}`}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <a
            href={HOME_HASH}
            className="sidebar-home-link"
            onClick={onCloseMobile}
          >
            <span aria-hidden="true">←</span>
            <span>Back to Homepage</span>
          </a>
          <div className="sidebar-rail-motif">
            <TrainIcon size={14} />
            <span>RailCore + Risk Engine</span>
          </div>
          <div>Conservative safety evaluation enabled</div>
        </div>
      </aside>
    </>
  );
}

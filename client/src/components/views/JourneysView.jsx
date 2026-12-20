import { useState } from "react";
import {
  formatMinutesSigned,
  formatRelativeTime,
} from "../../utils/formatters.js";
import { TrainIcon } from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { SubscriptionBadge } from "../ui/SubscriptionBadge.jsx";

export function JourneysView({
  journeys,
  loadError = null,
  onRetry,
  onAddJourney,
  onEditJourney,
  onTogglePause,
  onDeleteJourney,
  onOpenJourney,
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyId, setBusyId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const hasFilters = Boolean(search.trim()) || statusFilter !== "ALL";

  const filtered = journeys.filter((j) => {
    if (statusFilter !== "ALL" && j.monitoringStatus !== statusFilter) {
      return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        j.firstTrainNumber.toLowerCase().includes(q) ||
        j.connectingTrainNumber.toLowerCase().includes(q) ||
        j.interchangeStationCode.toLowerCase().includes(q)
      );
    }
    return true;
  });

  async function handleToggle(journey) {
    setBusyId(journey.id);
    try {
      await onTogglePause(journey);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id) {
    setBusyId(id);
    try {
      await onDeleteJourney(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  }

  function clearFilters() {
    setSearch("");
    setStatusFilter("ALL");
  }

  function renderActions(journey) {
    const isBusy = busyId === journey.id;
    const isPaused = journey.monitoringStatus === "PAUSED";

    return (
      <>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onOpenJourney(journey.id)}
        >
          Inspect
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onEditJourney(journey)}
          disabled={isBusy}
        >
          Edit
        </button>
        {journey.monitoringStatus !== "ARCHIVED" && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => handleToggle(journey)}
            disabled={isBusy}
          >
            {isPaused ? "Resume" : "Pause"}
          </button>
        )}
        {confirmDeleteId === journey.id ? (
          <>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => handleDelete(journey.id)}
              disabled={isBusy}
            >
              Confirm
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setConfirmDeleteId(null)}
              disabled={isBusy}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => setConfirmDeleteId(journey.id)}
            disabled={isBusy}
          >
            Delete
          </button>
        )}
      </>
    );
  }

  return (
    <section className="db-panel" aria-label="Journey management">
      <div className="db-panel-header">
        <div className="db-panel-title-wrap">
          <h2 className="db-panel-title">Monitored Connections</h2>
          <p className="db-panel-subtitle">
            {loadError
              ? "Unable to load journey inventory from backend"
              : `${filtered.length} of ${journeys.length} connection${journeys.length === 1 ? "" : "s"} shown`}
          </p>
        </div>

        <div className="filter-bar">
          <input
            type="search"
            className="input filter-search"
            placeholder="Search train number or station..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter journeys"
          />
          <select
            className="select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by monitoring status"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="ARCHIVED">Archived</option>
          </select>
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
        {loadError ? (
          <div className="db-state-box" role="alert">
            <span className="db-state-icon is-error" aria-hidden="true">
              <TrainIcon size={18} />
            </span>
            <p className="db-state-title">Unable to load journeys</p>
            <p className="db-state-desc">{loadError.message}</p>
            {loadError.code && (
              <span className="db-state-code">
                Code: {loadError.code}
                {loadError.status ? ` · HTTP ${loadError.status}` : ""}
              </span>
            )}
            {onRetry && (
              <button type="button" className="btn btn-sm" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="db-state-box">
            <span className="db-state-icon" aria-hidden="true">
              <TrainIcon size={18} />
            </span>
            <p className="db-state-title">
              {journeys.length === 0
                ? "No saved journeys yet"
                : "No journeys match your filters"}
            </p>
            <p className="db-state-desc">
              {journeys.length === 0
                ? "Add a train pair, interchange station, and minimum transfer buffer to begin monitoring."
                : "Try adjusting your search query or monitoring status filter."}
            </p>
            {journeys.length === 0 ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onAddJourney}
              >
                Create Journey
              </button>
            ) : hasFilters ? (
              <button type="button" className="btn btn-sm" onClick={clearFilters}>
                Clear Filters
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Desktop / Tablet Structured Table */}
            <div className="table-wrap db-journeys-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Route</th>
                    <th>Date</th>
                    <th>Risk</th>
                    <th>Transfer Buffer</th>
                    <th>Monitoring</th>
                    <th>Email Alerts</th>
                    <th>Last Checked</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((journey) => {
                    const remaining =
                      journey.latestRiskAssessment?.remainingBufferMinutes;
                    const hasRemaining =
                      typeof remaining === "number" && Number.isFinite(remaining);

                    return (
                      <tr key={journey.id}>
                        <td className="nowrap">
                          <div className="db-route-line" style={{ fontSize: 13.5 }}>
                            <span>{journey.firstTrainNumber}</span>
                            <span className="db-route-arrow" aria-hidden="true">→</span>
                            <span className="db-station-chip">
                              {journey.interchangeStationCode}
                            </span>
                            <span className="db-route-arrow" aria-hidden="true">→</span>
                            <span>{journey.connectingTrainNumber}</span>
                          </div>
                        </td>
                        <td className="mono nowrap" style={{ fontSize: 12.5 }}>
                          {journey.journeyDate}
                        </td>
                        <td>
                          <RiskBadge risk={journey.latestRisk || "UNKNOWN"} />
                        </td>
                        <td className="mono nowrap">
                          {hasRemaining ? formatMinutesSigned(remaining) : "—"}
                          <span
                            style={{
                              display: "block",
                              fontSize: 11,
                              color: "var(--db-text-muted)",
                            }}
                          >
                            min {journey.minimumTransferMinutes}m
                          </span>
                        </td>
                        <td>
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
                        </td>
                        <td>
                          <SubscriptionBadge
                            status={journey.notificationSubscriptionStatus}
                            passengerEmail={journey.passengerEmail}
                          />
                        </td>
                        <td style={{ color: "var(--db-text-secondary)", fontSize: 12.5 }}>
                          {formatRelativeTime(journey.lastCheckedAt)}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {renderActions(journey)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="db-journeys-mobile">
              {filtered.map((journey) => {
                const remaining =
                  journey.latestRiskAssessment?.remainingBufferMinutes;
                const hasRemaining =
                  typeof remaining === "number" && Number.isFinite(remaining);

                return (
                  <article key={journey.id} className="db-journey-mobile-card">
                    <div className="db-journey-mobile-top">
                      <div>
                        <div className="db-route-line" style={{ fontSize: 14 }}>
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
                        </div>
                      </div>
                      <RiskBadge risk={journey.latestRisk || "UNKNOWN"} />
                    </div>

                    <div className="db-journey-mobile-meta">
                      <div className="db-kv">
                        <span className="db-kv-label">Buffer</span>
                        <span className="db-kv-value mono">
                          {hasRemaining ? formatMinutesSigned(remaining) : "—"}{" "}
                          <span style={{ fontSize: 11.5, color: "var(--db-text-muted)", fontWeight: 500 }}>
                            (min {journey.minimumTransferMinutes}m)
                          </span>
                        </span>
                      </div>
                      <div className="db-kv">
                        <span className="db-kv-label">Last Checked</span>
                        <span className="db-kv-value" style={{ fontSize: 12.5 }}>
                          {formatRelativeTime(journey.lastCheckedAt)}
                        </span>
                      </div>
                      <div className="db-kv" style={{ gridColumn: "1 / -1" }}>
                        <span className="db-kv-label">Email Alerts</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                          <SubscriptionBadge
                            status={journey.notificationSubscriptionStatus}
                            passengerEmail={journey.passengerEmail}
                          />
                          {journey.passengerEmail && (
                            <span className="db-alert-time">{journey.passengerEmail}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="db-journey-mobile-actions">
                      {renderActions(journey)}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>
      {!loadError && journeys.length > 0 && (
        <div className="db-panel-footer">
          <span>
            Showing <strong>{filtered.length}</strong> of <strong>{journeys.length}</strong> saved journey
            {journeys.length === 1 ? "" : "s"}
          </span>
          <span>
            <strong>{journeys.filter((j) => j.monitoringStatus === "ACTIVE").length}</strong> active ·{" "}
            <strong>{journeys.filter((j) => j.monitoringStatus === "PAUSED").length}</strong> paused
            {journeys.some((j) => j.monitoringStatus === "ARCHIVED")
              ? ` · ${journeys.filter((j) => j.monitoringStatus === "ARCHIVED").length} archived`
              : ""}
          </span>
        </div>
      )}
    </section>
  );
}

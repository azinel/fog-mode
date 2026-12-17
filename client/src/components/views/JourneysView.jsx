import { useState } from "react";
import {
  formatMinutesSigned,
  formatRelativeTime,
} from "../../utils/formatters.js";
import { RiskBadge } from "../ui/RiskBadge.jsx";

export function JourneysView({
  journeys,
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

  return (
    <section className="panel" aria-label="Journey management">
      <div className="panel-header" style={{ flexWrap: "wrap" }}>
        <div className="filter-bar">
          <input
            type="search"
            className="input filter-search"
            placeholder="Filter by train or station..."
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
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onAddJourney}
        >
          + Add Journey
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p style={{ margin: "0 0 10px" }}>
            {journeys.length === 0
              ? "No saved journeys yet."
              : "No journeys match your current filters."}
          </p>
          {journeys.length === 0 && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onAddJourney}
            >
              Create Journey
            </button>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Connection</th>
                <th>Interchange</th>
                <th>Date</th>
                <th>Risk</th>
                <th>Remaining Buffer</th>
                <th>Monitoring</th>
                <th>Last Checked</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((journey) => {
                const isBusy = busyId === journey.id;
                const isPaused = journey.monitoringStatus === "PAUSED";

                return (
                  <tr key={journey.id}>
                    <td className="mono nowrap" style={{ fontWeight: 600 }}>
                      {journey.firstTrainNumber} → {journey.connectingTrainNumber}
                    </td>
                    <td>
                      <span className="interchange-chip">
                        {journey.interchangeStationCode}
                      </span>
                    </td>
                    <td className="mono nowrap">{journey.journeyDate}</td>
                    <td>
                      <RiskBadge risk={journey.latestRisk || "UNKNOWN"} />
                    </td>
                    <td className="mono">
                      {formatMinutesSigned(
                        journey.latestRiskAssessment?.remainingBufferMinutes
                      )}
                      <span
                        style={{
                          display: "block",
                          fontSize: 11,
                          color: "var(--text-muted)",
                        }}
                      >
                        req {journey.minimumTransferMinutes}m
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          journey.monitoringStatus === "ACTIVE"
                            ? "tone-ice"
                            : "tone-unknown"
                        }`}
                      >
                        {journey.monitoringStatus}
                      </span>
                    </td>
                    <td style={{ color: "var(--text-secondary)", fontSize: 12 }}>
                      {formatRelativeTime(journey.lastCheckedAt)}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenJourney(journey.id)}
                        >
                          Timeline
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
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

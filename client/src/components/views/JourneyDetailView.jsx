import { useCallback, useEffect, useState } from "react";
import { apiClient } from "../../api/client.js";
import {
  formatDateTime,
  getRiskMeta,
} from "../../utils/formatters.js";
import { ConnectionTimeline } from "../journeys/ConnectionTimeline.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { StateNotice } from "../ui/StateNotice.jsx";

async function fetchTrainWithFallback(client, trainNumber) {
  try {
    return await client.getTrainLive(trainNumber);
  } catch {
    try {
      return await client.getTrainSchedule(trainNumber);
    } catch {
      return null;
    }
  }
}

export function JourneyDetailView({
  journeyId,
  onBack,
  onEditJourney,
  onTogglePause,
  onDeleteJourney,
  client = apiClient,
}) {
  const [journey, setJourney] = useState(null);
  const [inboundTrain, setInboundTrain] = useState(null);
  const [outboundTrain, setOutboundTrain] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadDetails = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await client.getJourney(journeyId, { includeRisk: true });
      setJourney(detail);

      const [inData, outData, eventList] = await Promise.all([
        fetchTrainWithFallback(client, detail.firstTrainNumber),
        fetchTrainWithFallback(client, detail.connectingTrainNumber),
        client.listMonitoringEvents({ journeyId: detail.id }).catch(() => []),
      ]);

      setInboundTrain(inData);
      setOutboundTrain(outData);
      setEvents(Array.isArray(eventList) ? eventList : []);
    } catch (err) {
      setError(err?.message || "Failed to load journey details");
    } finally {
      setLoading(false);
    }
  }, [client, journeyId]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  if (loading) {
    return (
      <div className="panel">
        <p style={{ margin: 0, color: "var(--text-secondary)" }}>
          Loading connection timeline and live risk evaluation...
        </p>
      </div>
    );
  }

  if (error || !journey) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <StateNotice
          tone="error"
          title="Unable to load journey"
          message={error || "Journey not found"}
          action={
            <button type="button" className="btn btn-sm" onClick={onBack}>
              Back to Journeys
            </button>
          }
        />
      </div>
    );
  }

  const assessment = journey.riskAssessment || journey.latestRiskAssessment;
  const risk = assessment?.risk || journey.latestRisk || "UNKNOWN";
  const riskMeta = getRiskMeta(risk);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="panel">
        <div className="panel-header" style={{ marginBottom: 0, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={onBack}>
              ← Back
            </button>
            <div>
              <div className="train-pair" style={{ fontSize: 18 }}>
                <span>{journey.firstTrainNumber}</span>
                <span style={{ color: "var(--text-muted)" }}>→</span>
                <span>{journey.connectingTrainNumber}</span>
                <span className="interchange-chip">
                  {journey.interchangeStationCode}
                </span>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                Date: <span className="mono">{journey.journeyDate}</span> · Status:{" "}
                <strong style={{ color: "var(--text-primary)" }}>
                  {journey.monitoringStatus}
                </strong>{" "}
                · Min buffer:{" "}
                <span className="mono">{journey.minimumTransferMinutes}m</span>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={loadDetails}>
              Re-evaluate
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onEditJourney(journey)}
            >
              Edit
            </button>
            {journey.monitoringStatus !== "ARCHIVED" && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await onTogglePause(journey);
                  await loadDetails();
                }}
              >
                {journey.monitoringStatus === "PAUSED" ? "Resume" : "Pause"}
              </button>
            )}
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => onDeleteJourney(journey.id)}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      </div>

      {risk === "UNKNOWN" && (
        <StateNotice
          title="Connection Risk Uncertain (UNKNOWN)"
          message="Fog Mode does not assume missing delays are zero or mark unconfirmed, stale, or conflicting data as safe."
        />
      )}

      <ConnectionTimeline
        journey={journey}
        riskAssessment={assessment}
        inboundTrainData={inboundTrain}
        outboundTrainData={outboundTrain}
      />

      <div className="dashboard-split">
        <section className="panel" aria-label="Risk evaluation explanation">
          <div className="panel-header">
            <h3 className="panel-title">Risk Decision & Evidence</h3>
            <RiskBadge risk={risk} />
          </div>

          <p style={{ margin: "0 0 12px", color: "var(--text-secondary)" }}>
            {riskMeta.summary}
          </p>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 12,
              padding: "12px 0",
              borderTop: "1px solid var(--border-subtle)",
              borderBottom: "1px solid var(--border-subtle)",
              marginBottom: 14,
            }}
          >
            <div>
              <span className="meta-label">Confidence Level</span>
              <span className="meta-value" style={{ textTransform: "capitalize" }}>
                {assessment?.confidence?.level || "unknown"}
              </span>
            </div>
            <div>
              <span className="meta-label">Data Status</span>
              <span className="meta-value" style={{ textTransform: "capitalize" }}>
                {assessment?.confidence?.status || "insufficient"}
              </span>
            </div>
            <div>
              <span className="meta-label">Inbound Freshness</span>
              <span className="meta-value mono">
                {inboundTrain?.freshness?.state || "UNAVAILABLE"}
              </span>
            </div>
            <div>
              <span className="meta-label">Outbound Freshness</span>
              <span className="meta-value mono">
                {outboundTrain?.freshness?.state || "UNAVAILABLE"}
              </span>
            </div>
          </div>

          <strong style={{ fontSize: 12.5, color: "var(--text-primary)" }}>
            Decision Reasons
          </strong>
          {assessment?.reasons?.length ? (
            <ul className="reason-list">
              {assessment.reasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p style={{ color: "var(--text-muted)", fontSize: 12.5 }}>
              No detailed reasons recorded yet.
            </p>
          )}
        </section>

        <section className="panel" aria-label="Monitoring metadata and transitions">
          <div className="panel-header">
            <h3 className="panel-title">Monitoring Metadata & Transitions</h3>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
            <div>
              <span className="meta-label">Last Checked</span>
              <span className="meta-value">
                {formatDateTime(journey.lastCheckedAt)} ({journey.lastCheckStatus || "Not checked"})
              </span>
            </div>
            {journey.lastCheckError && (
              <div className="field-error">
                Last check error: {journey.lastCheckError}
              </div>
            )}
            <div>
              <span className="meta-label">Inbound Feed Retrieved</span>
              <span className="meta-value">
                {formatDateTime(inboundTrain?.freshness?.retrievedAt)}
              </span>
            </div>
            <div>
              <span className="meta-label">Outbound Feed Retrieved</span>
              <span className="meta-value">
                {formatDateTime(outboundTrain?.freshness?.retrievedAt)}
              </span>
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <strong style={{ fontSize: 12.5, display: "block", marginBottom: 8 }}>
              Risk Transition Log
            </strong>
            {events.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-muted)", fontSize: 12 }}>
                No risk transitions recorded for this journey.
              </p>
            ) : (
              <div className="activity-list">
                {events.map((ev) => (
                  <div key={ev.id} className="activity-item">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span className="mono" style={{ fontSize: 12 }}>
                        {ev.previousRisk} → {ev.newRisk}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {ev.direction}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      {ev.reasons?.[0]}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {formatDateTime(ev.detectedAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

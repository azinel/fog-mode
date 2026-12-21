import {
  formatMinutesPlain,
  formatMinutesSigned,
  getRiskMeta,
} from "../../utils/formatters.js";
import { ConnectionTimeline } from "./ConnectionTimeline.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { TimingBasisBadge } from "../ui/TimingBasisBadge.jsx";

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

/**
 * Read-only view for isolated SIMULATED / DEMO scenarios.
 * Never persists data, triggers monitoring checks, or sends SNS alerts.
 */
export function DemoJourneyDetailView({ journey, onBack }) {
  if (!journey) return null;

  const assessment = journey.latestRiskAssessment;
  const risk = assessment?.risk || journey.latestRisk || "UNKNOWN";
  const riskMeta = getRiskMeta(risk);

  const availableMinutes = assessment?.availableMinutes;
  const requiredMinutes =
    assessment?.requiredBufferMinutes ?? journey.minimumTransferMinutes;
  const remainingMinutes = assessment?.remainingBufferMinutes;
  const hasAvailable =
    typeof availableMinutes === "number" && Number.isFinite(availableMinutes);
  const hasRemaining =
    typeof remainingMinutes === "number" && Number.isFinite(remainingMinutes);
  const meterPct = computeMeterPercent(availableMinutes, requiredMinutes);

  const freshnessLabel = assessment?.confidence?.isStale
    ? "Stale feed"
    : assessment?.confidence?.hasConflicts
      ? "Timing conflict"
      : "Fresh (simulated)";

  return (
    <div className="db-stack">
      <div className="db-demo-banner" role="note">
        <span className="db-demo-pill">SIMULATED / DEMO</span>
        <span>
          Illustrative scenario using normalized train inputs evaluated by Fog Mode&apos;s
          connection risk engine. This is <strong>not live RailCore data</strong>, is
          never saved to DynamoDB, and never triggers EventBridge checks or emails.
        </span>
      </div>

      <section className="db-panel" aria-label="Demo journey header">
        <div className="db-detail-header">
          <div className="db-detail-title-group">
            <button type="button" className="btn btn-sm" onClick={onBack}>
              ← Back to Overview
            </button>
            <div>
              <div className="db-detail-route">
                <span>{journey.firstTrainNumber}</span>
                <span className="db-route-arrow" aria-hidden="true">→</span>
                <span className="db-station-chip">
                  {journey.interchangeStationCode}
                </span>
                <span className="db-route-arrow" aria-hidden="true">→</span>
                <span>{journey.connectingTrainNumber}</span>
              </div>
              <div className="db-detail-meta">
                <span className="mono">{journey.journeyDate}</span>
                <span className="db-demo-pill">SIMULATED / DEMO</span>
                <RiskBadge risk={risk} />
              </div>
            </div>
          </div>
          <span style={{ fontSize: 12.5, color: "var(--db-text-muted)" }}>
            Read-only scenario preview
          </span>
        </div>
      </section>

      <section
        className={`db-assessment-hero tone-${riskMeta.tone}`}
        aria-label="Simulated risk assessment"
      >
        <div>
          <div className="db-assessment-kicker">
            <span>Simulated Transfer Buffer</span>
            <RiskBadge risk={risk} />
          </div>
          <p className={`db-buffer-hero-number is-${riskMeta.tone}`}>
            {hasRemaining ? formatMinutesSigned(remainingMinutes) : "—"}
          </p>
          <p className="db-buffer-hero-caption">{riskMeta.summary}</p>
          <div className="db-assessment-meter-track" aria-hidden="true">
            <div
              className={`db-meter-fill tone-${riskMeta.tone}`}
              style={{ width: `${hasAvailable ? meterPct : 0}%` }}
            />
          </div>
        </div>

        <div className="db-assessment-metrics">
          <div className="db-kv">
            <span className="db-kv-label">Available Time</span>
            <span className="db-kv-value mono">
              {hasAvailable ? formatMinutesPlain(availableMinutes) : "—"}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Minimum Required</span>
            <span className="db-kv-value mono">
              {formatMinutesPlain(requiredMinutes)}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Confidence Level</span>
            <span className="db-kv-value" style={{ textTransform: "capitalize" }}>
              {assessment?.confidence?.level || "None"}
            </span>
          </div>
          <div className="db-kv">
            <span className="db-kv-label">Simulated Freshness</span>
            <span className="db-kv-value">{freshnessLabel}</span>
          </div>
        </div>
      </section>

      <ConnectionTimeline
        journey={journey}
        riskAssessment={assessment}
        inboundTrainData={journey.inboundTrainData}
        outboundTrainData={journey.outboundTrainData}
      />

      <div className="db-workspace-grid">
        <section className="db-panel" aria-label="Simulated risk decision">
          <div className="db-panel-header">
            <div className="db-panel-title-wrap">
              <h2 className="db-panel-title">Risk Decision & Evidence</h2>
              <p className="db-panel-subtitle">
                How the risk engine classifies this simulated scenario
              </p>
            </div>
            <RiskBadge risk={risk} />
          </div>

          <div className="db-panel-body db-stack-sm">
            {risk === "UNKNOWN" && (
              <div className="db-uncertainty-panel">
                <p className="db-uncertainty-title">
                  Conservative uncertainty classification (UNKNOWN)
                </p>
                <p className="db-uncertainty-text">
                  Missing delays, stale feeds, and predicted timings are never promoted to SAFE.
                </p>
              </div>
            )}

            <ul className="reason-list" style={{ margin: 0 }}>
              {assessment?.reasons?.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>

            <div className="db-feed-summary">
              <div className="db-kv">
                <span className="db-kv-label">Inbound ({journey.firstTrainNumber})</span>
                <span className="db-kv-value mono">
                  {journey.inboundTrainData?.freshness?.state || "UNKNOWN"}
                </span>
                <div style={{ marginTop: 4 }}>
                  <TimingBasisBadge type={assessment?.confidence?.inboundTimingType} />
                </div>
              </div>
              <div className="db-kv">
                <span className="db-kv-label">Outbound ({journey.connectingTrainNumber})</span>
                <span className="db-kv-value mono">
                  {journey.outboundTrainData?.freshness?.state || "UNKNOWN"}
                </span>
                <div style={{ marginTop: 4 }}>
                  <TimingBasisBadge type={assessment?.confidence?.outboundTimingType} />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="db-panel" aria-label="Isolation notice">
          <div className="db-panel-header">
            <div className="db-panel-title-wrap">
              <h2 className="db-panel-title">Demo Scenario Isolation</h2>
              <p className="db-panel-subtitle">Zero production side effects</p>
            </div>
            <span className="db-demo-pill">SIMULATED</span>
          </div>
          <div className="db-panel-body db-stack-sm">
            <p style={{ margin: 0, fontSize: 13, color: "var(--db-text-secondary)", lineHeight: 1.55 }}>
              This demonstration record exists strictly in the browser UI to showcase
              how Fog Mode renders <strong>{risk}</strong> assessments.
            </p>
            <div className="db-cycle-grid">
              <div className="db-kv">
                <span className="db-kv-label">DynamoDB Record</span>
                <span className="db-kv-value">Not stored</span>
              </div>
              <div className="db-kv">
                <span className="db-kv-label">EventBridge Checks</span>
                <span className="db-kv-value">Disabled</span>
              </div>
              <div className="db-kv">
                <span className="db-kv-label">SNS Email Alerts</span>
                <span className="db-kv-value">Never sent</span>
              </div>
              <div className="db-kv">
                <span className="db-kv-label">Data Source</span>
                <span className="db-kv-value">Simulated</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

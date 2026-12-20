import {
  formatDelay,
  formatMinutesPlain,
  formatMinutesSigned,
  formatTimingValue,
  getRiskMeta,
} from "../../utils/formatters.js";
import { TrainIcon } from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { TimingBasisBadge } from "../ui/TimingBasisBadge.jsx";

function findInterchangeStop(trainData, stationCode) {
  if (!trainData?.stops || !stationCode) return null;
  return (
    trainData.stops.find((s) => s.stationCode === stationCode.toUpperCase()) ||
    null
  );
}

function formatTimingOrDash(value) {
  if (!value || typeof value !== "string") {
    return "—";
  }
  return formatTimingValue(value);
}

/**
 * Signature Connection Timeline connecting Origin -> Interchange Arrival ->
 * Transfer Gate -> Interchange Departure -> Final Destination along a railway track.
 */
export function ConnectionTimeline({
  journey,
  riskAssessment,
  inboundTrainData,
  outboundTrainData,
}) {
  const risk = riskAssessment?.risk || journey.latestRisk || "UNKNOWN";
  const riskMeta = getRiskMeta(risk);

  const originStop = inboundTrainData?.stops?.[0] || null;
  const inboundInterchangeStop = findInterchangeStop(
    inboundTrainData,
    journey.interchangeStationCode
  );
  const outboundInterchangeStop = findInterchangeStop(
    outboundTrainData,
    journey.interchangeStationCode
  );
  const destinationStop = outboundTrainData?.stops?.length
    ? outboundTrainData.stops[outboundTrainData.stops.length - 1]
    : null;

  const inboundArrivalDisplay =
    riskAssessment?.details?.inboundArrival ||
    inboundInterchangeStop?.live?.arrival ||
    inboundInterchangeStop?.scheduled?.arrival ||
    null;

  const outboundDepartureDisplay =
    riskAssessment?.details?.outboundDeparture ||
    outboundInterchangeStop?.live?.departure ||
    outboundInterchangeStop?.scheduled?.departure ||
    null;

  const inboundTimingType =
    riskAssessment?.confidence?.inboundTimingType &&
    riskAssessment.confidence.inboundTimingType !== "unknown"
      ? riskAssessment.confidence.inboundTimingType
      : inboundInterchangeStop;

  const outboundTimingType =
    riskAssessment?.confidence?.outboundTimingType &&
    riskAssessment.confidence.outboundTimingType !== "unknown"
      ? riskAssessment.confidence.outboundTimingType
      : outboundInterchangeStop;

  const bothFeedsMissing = !inboundTrainData && !outboundTrainData;
  const hasAvailable =
    typeof riskAssessment?.availableMinutes === "number" &&
    Number.isFinite(riskAssessment.availableMinutes);
  const hasRemaining =
    typeof riskAssessment?.remainingBufferMinutes === "number" &&
    Number.isFinite(riskAssessment.remainingBufferMinutes);

  return (
    <section className="timeline-card" aria-label="Connection timeline">
      <div className="panel-header" style={{ marginBottom: 4, flexWrap: "wrap" }}>
        <div>
          <h2 className="panel-title">Connection Timeline</h2>
          <p className="page-context" style={{ marginTop: 2 }}>
            Scheduled, estimated, predicted, and confirmed-live timings are separated explicitly without inventing missing data.
          </p>
        </div>
        <RiskBadge risk={risk} />
      </div>

      {bothFeedsMissing && !hasAvailable && (
        <div className="db-uncertainty-panel" style={{ marginTop: 14 }}>
          <p className="db-uncertainty-title">Live timing feeds unavailable</p>
          <p className="db-uncertainty-text">
            Live timing data is currently unavailable. The connection cannot be classified reliably until RailCore returns current stop timings.
          </p>
        </div>
      )}

      <div className="db-timeline-scroll">
        <div className="timeline-track-grid">
          {/* 1. First Train Origin Departure */}
          <article className="timeline-node">
            <div className="timeline-node-kicker">
              <span>Origin Departure</span>
              <TrainIcon size={13} />
            </div>
            <div className="timeline-station">
              {originStop
                ? `${originStop.stationCode}${
                    originStop.stationName ? ` · ${originStop.stationName}` : ""
                  }`
                : `Train ${journey.firstTrainNumber} Origin`}
            </div>
            <div className="timeline-time-primary">
              {formatTimingOrDash(
                originStop?.live?.departure || originStop?.scheduled?.departure
              )}
            </div>
            <div className="timeline-time-sub">
              {originStop?.scheduled?.departure
                ? `Scheduled: ${formatTimingValue(originStop.scheduled.departure)}`
                : "No scheduled time returned"}
            </div>
            <div className="timeline-node-footer">
              <TimingBasisBadge stop={originStop} />
            </div>
          </article>

          {/* Track Connector Train A */}
          <div className="rail-connector" aria-hidden="true">
            <span className="rail-train-label">{journey.firstTrainNumber}</span>
            <div className="rail-line" />
          </div>

          {/* 2. First Train Arrival at Interchange */}
          <article className="timeline-node interchange">
            <div className="timeline-node-kicker">
              <span>Interchange Arrival</span>
              <span className="mono">{journey.interchangeStationCode}</span>
            </div>
            <div className="timeline-station">
              {inboundInterchangeStop?.stationName || journey.interchangeStationCode}
            </div>
            <div className="timeline-time-primary">
              {formatTimingOrDash(inboundArrivalDisplay)}
            </div>
            <div className="timeline-time-sub">
              {inboundInterchangeStop?.scheduled?.arrival
                ? `Scheduled: ${formatTimingValue(inboundInterchangeStop.scheduled.arrival)}`
                : "Scheduled time pending"}
            </div>
            <div className="timeline-time-sub">
              {formatDelay(
                riskAssessment?.details?.inboundDelayMinutes ??
                  inboundInterchangeStop?.delay?.arrivalMinutes
              )}
              {inboundInterchangeStop?.platform
                ? ` · PF ${inboundInterchangeStop.platform}`
                : ""}
            </div>
            <div className="timeline-node-footer">
              <TimingBasisBadge
                type={
                  typeof inboundTimingType === "string"
                    ? inboundTimingType
                    : undefined
                }
                stop={
                  typeof inboundTimingType === "object"
                    ? inboundTimingType
                    : undefined
                }
              />
            </div>
          </article>

          {/* 3. Transfer Gate */}
          <div className={`transfer-gate tone-${riskMeta.tone}`}>
            <span
              className="mono"
              style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase" }}
            >
              Transfer Gate
            </span>
            <div className="timeline-time-primary" style={{ fontSize: 18 }}>
              {hasAvailable ? formatMinutesPlain(riskAssessment.availableMinutes) : "—"}
            </div>
            <div style={{ fontSize: 12, color: "var(--db-text-secondary)" }}>
              Required:{" "}
              <strong className="mono" style={{ color: "var(--db-text-primary)" }}>
                {formatMinutesPlain(
                  riskAssessment?.requiredBufferMinutes ??
                    journey.minimumTransferMinutes
                )}
              </strong>
            </div>
            <div style={{ fontSize: 12, color: "var(--db-text-secondary)" }}>
              Buffer:{" "}
              <strong className="mono" style={{ color: "var(--db-text-primary)" }}>
                {hasRemaining
                  ? formatMinutesSigned(riskAssessment.remainingBufferMinutes)
                  : "—"}
              </strong>
            </div>
          </div>

          {/* 4. Connecting Train Departure at Interchange */}
          <article className="timeline-node interchange">
            <div className="timeline-node-kicker">
              <span>Connecting Departure</span>
              <span className="mono">{journey.interchangeStationCode}</span>
            </div>
            <div className="timeline-station">
              {outboundInterchangeStop?.stationName || journey.interchangeStationCode}
            </div>
            <div className="timeline-time-primary">
              {formatTimingOrDash(outboundDepartureDisplay)}
            </div>
            <div className="timeline-time-sub">
              {outboundInterchangeStop?.scheduled?.departure
                ? `Scheduled: ${formatTimingValue(outboundInterchangeStop.scheduled.departure)}`
                : "Scheduled time pending"}
            </div>
            <div className="timeline-time-sub">
              {formatDelay(
                riskAssessment?.details?.outboundDelayMinutes ??
                  outboundInterchangeStop?.delay?.departureMinutes
              )}
              {outboundInterchangeStop?.platform
                ? ` · PF ${outboundInterchangeStop.platform}`
                : ""}
            </div>
            <div className="timeline-node-footer">
              <TimingBasisBadge
                type={
                  typeof outboundTimingType === "string"
                    ? outboundTimingType
                    : undefined
                }
                stop={
                  typeof outboundTimingType === "object"
                    ? outboundTimingType
                    : undefined
                }
              />
            </div>
          </article>

          {/* Track Connector Train B */}
          <div className="rail-connector" aria-hidden="true">
            <span className="rail-train-label">{journey.connectingTrainNumber}</span>
            <div className="rail-line" />
          </div>

          {/* 5. Final Destination */}
          <article className="timeline-node">
            <div className="timeline-node-kicker">
              <span>Final Destination</span>
              <TrainIcon size={13} />
            </div>
            <div className="timeline-station">
              {destinationStop
                ? `${destinationStop.stationCode}${
                    destinationStop.stationName
                      ? ` · ${destinationStop.stationName}`
                      : ""
                  }`
                : `Train ${journey.connectingTrainNumber} Destination`}
            </div>
            <div className="timeline-time-primary">
              {formatTimingOrDash(
                destinationStop?.live?.arrival ||
                  destinationStop?.scheduled?.arrival
              )}
            </div>
            <div className="timeline-time-sub">
              {destinationStop?.scheduled?.arrival
                ? `Scheduled: ${formatTimingValue(destinationStop.scheduled.arrival)}`
                : "No scheduled time returned"}
            </div>
            <div className="timeline-node-footer">
              <TimingBasisBadge stop={destinationStop} />
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

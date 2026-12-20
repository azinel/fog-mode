import { useEffect, useState } from "react";
import { validateJourneyForm } from "../../utils/journeyValidation.js";
import { StateNotice } from "../ui/StateNotice.jsx";
import { SubscriptionBadge } from "../ui/SubscriptionBadge.jsx";

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function JourneyFormModal({
  isOpen,
  initialJourney = null,
  onClose,
  onSubmit,
}) {
  const isEditing = Boolean(initialJourney);

  const [values, setValues] = useState({
    firstTrainNumber: "",
    connectingTrainNumber: "",
    interchangeStationCode: "",
    journeyDate: getTodayDateString(),
    minimumTransferMinutes: "15",
    passengerEmail: "",
    monitoringStatus: "ACTIVE",
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [apiError, setApiError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (initialJourney) {
      setValues({
        firstTrainNumber: initialJourney.firstTrainNumber || "",
        connectingTrainNumber: initialJourney.connectingTrainNumber || "",
        interchangeStationCode: initialJourney.interchangeStationCode || "",
        journeyDate: initialJourney.journeyDate || getTodayDateString(),
        minimumTransferMinutes: String(
          initialJourney.minimumTransferMinutes ?? 10
        ),
        passengerEmail: initialJourney.passengerEmail || "",
        monitoringStatus: initialJourney.monitoringStatus || "ACTIVE",
      });
    } else {
      setValues({
        firstTrainNumber: "",
        connectingTrainNumber: "",
        interchangeStationCode: "",
        journeyDate: getTodayDateString(),
        minimumTransferMinutes: "15",
        passengerEmail: "",
        monitoringStatus: "ACTIVE",
      });
    }
    setFieldErrors({});
    setApiError(null);
  }, [isOpen, initialJourney]);

  if (!isOpen) {
    return null;
  }

  function handleChange(field, nextValue) {
    setValues((prev) => ({ ...prev, [field]: nextValue }));
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const copy = { ...prev };
      delete copy[field];
      return copy;
    });
    setApiError(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const validation = validateJourneyForm(values, {
      requireEmail: !isEditing,
    });
    if (!validation.isValid) {
      setFieldErrors(validation.errors);
      return;
    }

    setSubmitting(true);
    setApiError(null);

    try {
      const payload = isEditing
        ? validation.normalized
        : {
            firstTrainNumber: validation.normalized.firstTrainNumber,
            connectingTrainNumber: validation.normalized.connectingTrainNumber,
            interchangeStationCode: validation.normalized.interchangeStationCode,
            journeyDate: validation.normalized.journeyDate,
            minimumTransferMinutes: validation.normalized.minimumTransferMinutes,
            passengerEmail: validation.normalized.passengerEmail,
          };

      await onSubmit(payload);
      onClose();
    } catch (err) {
      const nextFieldErrors = {};
      if (Array.isArray(err?.details)) {
        for (const item of err.details) {
          if (item?.field && item?.message) {
            nextFieldErrors[item.field] = item.message;
          }
        }
      }
      if (Object.keys(nextFieldErrors).length > 0) {
        setFieldErrors(nextFieldErrors);
      }
      setApiError(err?.message || "Failed to save journey");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="journey-modal-title"
    >
      <div className="modal-dialog">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h2 id="journey-modal-title" className="panel-title">
            {isEditing ? "Edit Monitored Journey" : "Add Monitored Journey"}
          </h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            disabled={submitting}
          >
            Close
          </button>
        </div>
        <p style={{ margin: 0, color: "var(--db-text-secondary)", fontSize: 13 }}>
          Specify both train numbers, your interchange station code, and your minimum required transfer time.
        </p>

        {apiError && (
          <div style={{ marginTop: 12 }}>
            <StateNotice tone="error" message={apiError} />
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="firstTrainNumber">
                First Train Number
              </label>
              <input
                id="firstTrainNumber"
                className="input mono"
                placeholder="e.g. 69188"
                value={values.firstTrainNumber}
                onChange={(e) => handleChange("firstTrainNumber", e.target.value)}
                disabled={submitting}
                required
              />
              {fieldErrors.firstTrainNumber && (
                <span className="field-error">{fieldErrors.firstTrainNumber}</span>
              )}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="connectingTrainNumber">
                Connecting Train Number
              </label>
              <input
                id="connectingTrainNumber"
                className="input mono"
                placeholder="e.g. 12951"
                value={values.connectingTrainNumber}
                onChange={(e) =>
                  handleChange("connectingTrainNumber", e.target.value)
                }
                disabled={submitting}
                required
              />
              {fieldErrors.connectingTrainNumber && (
                <span className="field-error">
                  {fieldErrors.connectingTrainNumber}
                </span>
              )}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="interchangeStationCode">
                Interchange Station Code
              </label>
              <input
                id="interchangeStationCode"
                className="input mono"
                placeholder="e.g. RTM"
                value={values.interchangeStationCode}
                onChange={(e) =>
                  handleChange(
                    "interchangeStationCode",
                    e.target.value.toUpperCase()
                  )
                }
                disabled={submitting}
                required
              />
              {fieldErrors.interchangeStationCode && (
                <span className="field-error">
                  {fieldErrors.interchangeStationCode}
                </span>
              )}
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="journeyDate">
                Journey Date
              </label>
              <input
                id="journeyDate"
                type="date"
                className="input mono"
                value={values.journeyDate}
                onChange={(e) => handleChange("journeyDate", e.target.value)}
                disabled={submitting}
                required
              />
              {fieldErrors.journeyDate && (
                <span className="field-error">{fieldErrors.journeyDate}</span>
              )}
            </div>

            <div className={`form-field ${isEditing ? "" : "full"}`}>
              <label className="form-label" htmlFor="minimumTransferMinutes">
                Minimum Transfer Buffer (minutes)
              </label>
              <input
                id="minimumTransferMinutes"
                type="number"
                min="0"
                max="1440"
                className="input mono"
                value={values.minimumTransferMinutes}
                onChange={(e) =>
                  handleChange("minimumTransferMinutes", e.target.value)
                }
                disabled={submitting}
                required
              />
              {fieldErrors.minimumTransferMinutes && (
                <span className="field-error">
                  {fieldErrors.minimumTransferMinutes}
                </span>
              )}
            </div>

            {isEditing && (
              <div className="form-field">
                <label className="form-label" htmlFor="monitoringStatus">
                  Monitoring Status
                </label>
                <select
                  id="monitoringStatus"
                  className="select"
                  value={values.monitoringStatus}
                  onChange={(e) =>
                    handleChange("monitoringStatus", e.target.value)
                  }
                  disabled={submitting}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PAUSED">PAUSED</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
            )}

            <div className="form-field full">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <label className="form-label" htmlFor="passengerEmail">
                  Passenger Alert Email{!isEditing ? " *" : ""}
                </label>
                {isEditing && (
                  <SubscriptionBadge
                    status={initialJourney.notificationSubscriptionStatus}
                    passengerEmail={initialJourney.passengerEmail}
                  />
                )}
              </div>
              <input
                id="passengerEmail"
                type="email"
                className="input"
                placeholder="passenger@example.com"
                value={values.passengerEmail}
                onChange={(e) => handleChange("passengerEmail", e.target.value)}
                disabled={submitting}
                required={!isEditing}
                autoComplete="email"
              />
              {fieldErrors.passengerEmail && (
                <span className="field-error">{fieldErrors.passengerEmail}</span>
              )}
              <div className="db-inline-note">
                AWS SNS sends a confirmation email to this address. You must confirm
                the subscription before receiving alerts for this journey. Alerts are
                filtered by journey ID so you only receive updates for your own journeys.
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              marginTop: 20,
            }}
          >
            <button
              type="button"
              className="btn"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting
                ? "Saving..."
                : isEditing
                  ? "Save Changes"
                  : "Create Journey"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

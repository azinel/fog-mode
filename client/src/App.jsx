import { useCallback, useEffect, useState } from "react";
import "./styles/dashboard.css";
import { apiClient } from "./api/client.js";
import { Sidebar } from "./components/layout/Sidebar.jsx";
import { Topbar } from "./components/layout/Topbar.jsx";
import { JourneyFormModal } from "./components/journeys/JourneyFormModal.jsx";
import { DemoJourneyDetailView } from "./components/journeys/DemoJourneyDetailView.jsx";
import { findDemoJourneyById } from "./constants/demoJourneys.js";
import { DashboardView } from "./components/views/DashboardView.jsx";
import { JourneysView } from "./components/views/JourneysView.jsx";
import { JourneyDetailView } from "./components/views/JourneyDetailView.jsx";
import { NotificationsView } from "./components/views/NotificationsView.jsx";
import { StateNotice } from "./components/ui/StateNotice.jsx";

const VIEW_HEADERS = {
  overview: {
    title: "Connection Intelligence",
    subtitle: "Live connection risk monitoring, transfer buffers, and transition alerts",
  },
  journeys: {
    title: "My Journeys",
    subtitle: "Create, filter, pause, and inspect monitored rail connections",
  },
  "journey-detail": {
    title: "Journey Details",
    subtitle: "Transfer buffer assessment, timing evidence, and monitoring audit log",
  },
  "demo-detail": {
    title: "Demo Scenario Preview",
    subtitle: "Simulated read-only connection assessment — not live RailCore data",
  },
  notifications: {
    title: "Notifications",
    subtitle: "Risk transition alerts, delivery status, and retry controls",
  },
};

function formatApiError(err, fallback) {
  if (!err) return { message: fallback, code: null, status: 0, requestId: null };
  return {
    message: err.message || fallback,
    code: err.code || null,
    status: err.status || 0,
    requestId: err.requestId || null,
  };
}

export function App({ client = apiClient }) {
  const [activeView, setActiveView] = useState("overview");
  const [selectedJourneyId, setSelectedJourneyId] = useState(null);
  const [selectedDemoId, setSelectedDemoId] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [journeys, setJourneys] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [monitoringStatus, setMonitoringStatus] = useState(null);
  const [healthStatus, setHealthStatus] = useState(null);

  const [apiErrors, setApiErrors] = useState({
    health: null,
    journeys: null,
    notifications: null,
    monitoring: null,
  });

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [bannerError, setBannerError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);
  const [runningCycle, setRunningCycle] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingJourney, setEditingJourney] = useState(null);

  const refreshAll = useCallback(async () => {
    setBannerError(null);
    setRefreshing(true);
    try {
      const [healthRes, journeysRes, notificationsRes, statusRes] =
        await Promise.allSettled([
          client.getHealth(),
          client.listJourneys(),
          client.listNotifications(),
          client.getMonitoringStatus(),
        ]);

      const nextErrors = {
        health: null,
        journeys: null,
        notifications: null,
        monitoring: null,
      };

      if (healthRes.status === "fulfilled") {
        setHealthStatus(healthRes.value);
      } else {
        setHealthStatus(null);
        nextErrors.health = formatApiError(
          healthRes.reason,
          "Backend health check failed"
        );
      }

      if (journeysRes.status === "fulfilled") {
        setJourneys(Array.isArray(journeysRes.value) ? journeysRes.value : []);
      } else {
        nextErrors.journeys = formatApiError(
          journeysRes.reason,
          "Failed to load journeys from server"
        );
      }

      if (notificationsRes.status === "fulfilled") {
        setNotifications(
          Array.isArray(notificationsRes.value) ? notificationsRes.value : []
        );
      } else {
        nextErrors.notifications = formatApiError(
          notificationsRes.reason,
          "Failed to load notifications from server"
        );
      }

      if (statusRes.status === "fulfilled") {
        setMonitoringStatus(statusRes.value);
      } else {
        setMonitoringStatus(null);
        nextErrors.monitoring = formatApiError(
          statusRes.reason,
          "Monitoring status is currently unavailable"
        );
      }

      setApiErrors(nextErrors);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [client]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  function openAddModal() {
    setEditingJourney(null);
    setModalOpen(true);
  }

  function openEditModal(journey) {
    setEditingJourney(journey);
    setModalOpen(true);
  }

  function openJourneyDetail(id) {
    setSelectedJourneyId(id);
    setSelectedDemoId(null);
    setActiveView("journey-detail");
  }

  function openDemoDetail(id) {
    setSelectedDemoId(id);
    setSelectedJourneyId(null);
    setActiveView("demo-detail");
  }

  async function handleSaveJourney(payload) {
    if (editingJourney) {
      const updated = await client.updateJourney(editingJourney.id, payload);
      if (
        payload.passengerEmail &&
        updated?.notificationSubscriptionStatus === "PENDING_CONFIRMATION"
      ) {
        setActionNotice(
          "Journey updated. AWS SNS sends a confirmation email — please confirm your subscription before receiving alerts."
        );
      } else if (
        payload.passengerEmail &&
        updated?.notificationSubscriptionStatus === "FAILED"
      ) {
        setActionNotice(
          `Journey updated, but email subscription failed (${updated.notificationSubscriptionError || "SNS error"}).`
        );
      } else {
        setActionNotice("Journey updated.");
      }
    } else {
      const created = await client.createJourney(payload);
      if (created?.notificationSubscriptionStatus === "PENDING_CONFIRMATION") {
        setActionNotice(
          "Journey added. AWS SNS sends a confirmation email to your inbox — confirm the link before alerts can be delivered."
        );
      } else if (created?.notificationSubscriptionStatus === "FAILED") {
        setActionNotice(
          `Journey added, but email subscription failed (${created.notificationSubscriptionError || "SNS error"}). Open Journey Details to retry.`
        );
      } else {
        setActionNotice("Journey added to monitoring.");
      }
    }
    await refreshAll();
  }

  async function handleTogglePause(journey) {
    const nextStatus =
      journey.monitoringStatus === "PAUSED" ? "ACTIVE" : "PAUSED";
    try {
      await client.updateJourney(journey.id, { monitoringStatus: nextStatus });
      setActionNotice(
        `Journey ${journey.firstTrainNumber} → ${journey.connectingTrainNumber} is now ${nextStatus}.`
      );
      await refreshAll();
    } catch (err) {
      setBannerError(
        err?.message || "Failed to update monitoring status"
      );
    }
  }

  async function handleDeleteJourney(id) {
    try {
      await client.deleteJourney(id);
      setActionNotice("Journey deleted.");
      if (selectedJourneyId === id) {
        setSelectedJourneyId(null);
        setActiveView("journeys");
      }
      await refreshAll();
    } catch (err) {
      setBannerError(err?.message || "Failed to delete journey");
    }
  }

  async function handleRunCycle() {
    setRunningCycle(true);
    setBannerError(null);
    try {
      const result = await client.runMonitoringCycle(true);
      setActionNotice(
        `Monitoring check completed: ${result.checkedCount} checked, ${result.transitionCount} transitions, ${result.failedCount} failed.`
      );
      await refreshAll();
    } catch (err) {
      const detail = err?.code ? ` (${err.code})` : "";
      setBannerError(`${err?.message || "Monitoring check failed"}${detail}`);
    } finally {
      setRunningCycle(false);
    }
  }

  async function handleRetryNotification(id) {
    setBannerError(null);
    try {
      const updated = await client.retryNotification(id);
      setActionNotice(
        updated.status === "SENT"
          ? "Notification delivered successfully."
          : `Notification retry finished with status ${updated.status}.`
      );
      await refreshAll();
    } catch (err) {
      const detail = err?.code ? ` (${err.code})` : "";
      setBannerError(`${err?.message || "Failed to retry notification"}${detail}`);
    }
  }

  const counts = {
    activeJourneys: apiErrors.journeys
      ? 0
      : journeys.filter((j) => j.monitoringStatus === "ACTIVE").length,
    totalNotifications: apiErrors.notifications ? 0 : notifications.length,
    failedNotifications: apiErrors.notifications
      ? 0
      : notifications.filter((n) => n.status === "FAILED").length,
  };

  const header = VIEW_HEADERS[activeView] || VIEW_HEADERS.overview;

  return (
    <div className="app-shell">
      <Sidebar
        activeView={activeView}
        onNavigate={(view) => {
          setActiveView(view);
          setActionNotice(null);
        }}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        counts={counts}
      />

      <div className="main-area">
        <Topbar
          title={header.title}
          subtitle={header.subtitle}
          monitoringStatus={monitoringStatus}
          healthStatus={healthStatus}
          healthError={apiErrors.health}
          monitoringError={apiErrors.monitoring}
          runningCycle={runningCycle}
          refreshing={refreshing}
          onRunCycle={handleRunCycle}
          onRefresh={refreshAll}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="page-content">
          {bannerError && (
            <StateNotice
              tone="error"
              title="Action failed"
              message={bannerError}
              action={
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setBannerError(null)}
                >
                  Dismiss
                </button>
              }
            />
          )}

          {actionNotice && (
            <StateNotice
              message={actionNotice}
              action={
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setActionNotice(null)}
                >
                  Dismiss
                </button>
              }
            />
          )}

          {loading ? (
            <div className="db-panel">
              <div className="db-panel-body db-stack-sm">
                <p style={{ margin: 0, color: "var(--db-text-secondary)", fontSize: 13 }}>
                  Loading connection intelligence from Fog Mode API...
                </p>
                <div className="db-skeleton-row" />
                <div className="db-skeleton-row" />
                <div className="db-skeleton-row" />
              </div>
            </div>
          ) : activeView === "overview" ? (
            <DashboardView
              journeys={journeys}
              notifications={notifications}
              monitoringStatus={monitoringStatus}
              healthStatus={healthStatus}
              apiErrors={apiErrors}
              onRefresh={refreshAll}
              onAddJourney={openAddModal}
              onOpenJourney={openJourneyDetail}
              onOpenDemo={openDemoDetail}
              onNavigate={setActiveView}
            />
          ) : activeView === "journeys" ? (
            <JourneysView
              journeys={journeys}
              loadError={apiErrors.journeys}
              onRetry={refreshAll}
              onAddJourney={openAddModal}
              onEditJourney={openEditModal}
              onTogglePause={handleTogglePause}
              onDeleteJourney={handleDeleteJourney}
              onOpenJourney={openJourneyDetail}
            />
          ) : activeView === "journey-detail" && selectedJourneyId ? (
            <JourneyDetailView
              journeyId={selectedJourneyId}
              onBack={() => setActiveView("journeys")}
              onEditJourney={openEditModal}
              onTogglePause={handleTogglePause}
              onDeleteJourney={handleDeleteJourney}
              client={client}
            />
          ) : activeView === "demo-detail" && selectedDemoId ? (
            <DemoJourneyDetailView
              journey={findDemoJourneyById(selectedDemoId)}
              onBack={() => setActiveView("overview")}
            />
          ) : (
            <NotificationsView
              notifications={notifications}
              journeys={journeys}
              monitoringStatus={monitoringStatus}
              healthStatus={healthStatus}
              apiErrors={apiErrors}
              loadError={apiErrors.notifications}
              onRetryLoad={refreshAll}
              onRetryNotification={handleRetryNotification}
              onNavigate={setActiveView}
            />
          )}
        </main>
      </div>

      <JourneyFormModal
        isOpen={modalOpen}
        initialJourney={editingJourney}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveJourney}
      />
    </div>
  );
}

export default App;

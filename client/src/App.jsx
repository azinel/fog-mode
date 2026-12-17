import { useCallback, useEffect, useState } from "react";
import { apiClient } from "./api/client.js";
import { Sidebar } from "./components/layout/Sidebar.jsx";
import { Topbar } from "./components/layout/Topbar.jsx";
import { JourneyFormModal } from "./components/journeys/JourneyFormModal.jsx";
import { DashboardView } from "./components/views/DashboardView.jsx";
import { JourneysView } from "./components/views/JourneysView.jsx";
import { JourneyDetailView } from "./components/views/JourneyDetailView.jsx";
import { NotificationsView } from "./components/views/NotificationsView.jsx";
import { StateNotice } from "./components/ui/StateNotice.jsx";

const VIEW_HEADERS = {
  overview: {
    title: "Overview",
    subtitle: "Active connection health, transfer buffers, and recent risk alerts",
  },
  journeys: {
    title: "My Journeys",
    subtitle: "Create, edit, pause, and inspect monitored rail connections",
  },
  "journey-detail": {
    title: "Journey Details",
    subtitle: "Connection timeline, timing certainty, and transition audit log",
  },
  notifications: {
    title: "Notifications",
    subtitle: "Risk transition alerts and delivery status",
  },
};

export function App({ client = apiClient }) {
  const [activeView, setActiveView] = useState("overview");
  const [selectedJourneyId, setSelectedJourneyId] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [journeys, setJourneys] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [monitoringStatus, setMonitoringStatus] = useState(null);
  const [healthStatus, setHealthStatus] = useState(null);

  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);
  const [runningCycle, setRunningCycle] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingJourney, setEditingJourney] = useState(null);

  const refreshAll = useCallback(async () => {
    setBannerError(null);
    try {
      const [healthRes, journeysRes, notificationsRes, statusRes] =
        await Promise.allSettled([
          client.getHealth(),
          client.listJourneys(),
          client.listNotifications(),
          client.getMonitoringStatus(),
        ]);

      if (healthRes.status === "fulfilled") {
        setHealthStatus(healthRes.value);
      } else {
        setHealthStatus(null);
      }

      if (journeysRes.status === "fulfilled") {
        setJourneys(journeysRes.value);
      } else {
        setBannerError(
          journeysRes.reason?.message || "Failed to load journeys from server"
        );
      }

      if (notificationsRes.status === "fulfilled") {
        setNotifications(notificationsRes.value);
      }

      if (statusRes.status === "fulfilled") {
        setMonitoringStatus(statusRes.value);
      }
    } finally {
      setLoading(false);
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
    setActiveView("journey-detail");
  }

  async function handleSaveJourney(payload) {
    if (editingJourney) {
      await client.updateJourney(editingJourney.id, payload);
      setActionNotice("Journey updated.");
    } else {
      await client.createJourney(payload);
      setActionNotice("Journey added to monitoring.");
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
      setBannerError(err?.message || "Failed to update monitoring status");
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
      setBannerError(err?.message || "Monitoring check failed");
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
      setBannerError(err?.message || "Failed to retry notification");
    }
  }

  const counts = {
    activeJourneys: journeys.filter((j) => j.monitoringStatus === "ACTIVE").length,
    totalNotifications: notifications.length,
    failedNotifications: notifications.filter((n) => n.status === "FAILED")
      .length,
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
          runningCycle={runningCycle}
          onRunCycle={handleRunCycle}
          onRefresh={refreshAll}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="page-content">
          {bannerError && (
            <StateNotice
              tone="error"
              title="Error"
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
            <div className="panel">
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                Connecting to Fog Mode backend...
              </p>
            </div>
          ) : activeView === "overview" ? (
            <DashboardView
              journeys={journeys}
              notifications={notifications}
              monitoringStatus={monitoringStatus}
              healthStatus={healthStatus}
              onAddJourney={openAddModal}
              onOpenJourney={openJourneyDetail}
              onNavigate={setActiveView}
            />
          ) : activeView === "journeys" ? (
            <JourneysView
              journeys={journeys}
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
          ) : (
            <NotificationsView
              notifications={notifications}
              onRetryNotification={handleRetryNotification}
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

import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer as createViteServer } from "vite";

let vite;

test.before(async () => {
  vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });
});

test.after(async () => {
  await vite?.close();
});

test("ConnectionTimeline renders milestones, transfer gate, and timing basis distinctions", async () => {
  const { ConnectionTimeline } = await vite.ssrLoadModule(
    "/src/components/journeys/ConnectionTimeline.jsx"
  );

  const html = renderToStaticMarkup(
    React.createElement(ConnectionTimeline, {
      journey: {
        id: "11111111-1111-4111-8111-111111111111",
        firstTrainNumber: "69188",
        connectingTrainNumber: "12951",
        interchangeStationCode: "RTM",
        minimumTransferMinutes: 15,
        journeyDate: "2026-12-18",
        monitoringStatus: "ACTIVE",
      },
      riskAssessment: {
        risk: "AT_RISK",
        availableMinutes: 12,
        requiredBufferMinutes: 15,
        remainingBufferMinutes: -3,
        confidence: {
          inboundTimingType: "confirmed_live",
          outboundTimingType: "predicted",
        },
        details: {
          inboundArrival: "2026-12-18T18:18:00+05:30",
          outboundDeparture: "2026-12-18T18:30:00+05:30",
          inboundDelayMinutes: 18,
          outboundDelayMinutes: 0,
        },
      },
      inboundTrainData: {
        stops: [
          {
            stationCode: "BRC",
            stationName: "Vadodara Jn",
            scheduled: { departure: "14:10" },
            live: {
              departure: "14:10",
              timingBasis: "ACTUAL",
              timingClassification: "confirmed_live",
              isConfirmedLive: true,
            },
          },
          {
            stationCode: "RTM",
            stationName: "Ratlam Junction",
            platform: "4",
            scheduled: { arrival: "18:00" },
            delay: { arrivalMinutes: 18 },
          },
        ],
      },
      outboundTrainData: {
        stops: [
          {
            stationCode: "RTM",
            stationName: "Ratlam Junction",
            platform: "5",
            scheduled: { departure: "18:30" },
            delay: { departureMinutes: 0 },
          },
          {
            stationCode: "NDLS",
            stationName: "New Delhi",
            scheduled: { arrival: "06:30" },
            live: {
              arrival: "06:30",
              timingBasis: "ESTIMATED",
              timingClassification: "predicted",
              isConfirmedLive: false,
            },
          },
        ],
      },
    })
  );

  assert.match(html, /Connection Timeline/);
  assert.match(html, /Vadodara Jn/);
  assert.match(html, /Ratlam Junction/);
  assert.match(html, /New Delhi/);
  assert.match(html, /12 min/);
  assert.match(html, /15 min/);
  assert.match(html, /-3m/);
  assert.match(html, /Confirmed Live/);
  assert.match(html, /Predicted/);
  assert.match(html, /Estimated/);
  assert.match(html, /At Risk/);
});

test("DashboardView and NotificationsView render empty, UNKNOWN, and alert states", async () => {
  const { DashboardView } = await vite.ssrLoadModule(
    "/src/components/views/DashboardView.jsx"
  );
  const { NotificationsView } = await vite.ssrLoadModule(
    "/src/components/views/NotificationsView.jsx"
  );

  const dashHtml = renderToStaticMarkup(
    React.createElement(DashboardView, {
      journeys: [
        {
          id: "j1",
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          minimumTransferMinutes: 10,
          journeyDate: "2026-12-18",
          monitoringStatus: "ACTIVE",
          latestRisk: "UNKNOWN",
          lastCheckedAt: null,
        },
      ],
      notifications: [],
      monitoringStatus: { enabled: false, schedulerRunning: false },
      healthStatus: { status: "ok" },
      onAddJourney: () => {},
      onOpenJourney: () => {},
      onNavigate: () => {},
    })
  );

  assert.match(dashHtml, /69188/);
  assert.match(dashHtml, /12951/);
  assert.match(dashHtml, /Unknown/);
  assert.match(dashHtml, /\+ Add Journey/);

  const notifHtml = renderToStaticMarkup(
    React.createElement(NotificationsView, {
      notifications: [
        {
          id: "n1",
          type: "CONNECTION_MISSED",
          riskLevel: "MISSED",
          status: "FAILED",
          attemptCount: 3,
          message: "Connection missed at RTM",
          firstTrainNumber: "69188",
          connectingTrainNumber: "12951",
          interchangeStationCode: "RTM",
          eventTimestamp: "2026-12-17T12:00:00.000Z",
          lastError: "Delivery failed (SNS_UNAVAILABLE)",
        },
      ],
      onRetryNotification: () => {},
    })
  );

  assert.match(notifHtml, /Connection missed/);
  assert.match(notifHtml, /FAILED/);
  assert.match(notifHtml, /Retry Delivery/);
  assert.match(notifHtml, /SNS_UNAVAILABLE/);
});

test("hash routing maps / and section anchors to landing page and #/app to dashboard", async () => {
  const { getRouteFromHash } = await vite.ssrLoadModule("/src/utils/routing.js");

  assert.equal(getRouteFromHash(""), "landing");
  assert.equal(getRouteFromHash("#"), "landing");
  assert.equal(getRouteFromHash("#/"), "landing");
  assert.equal(getRouteFromHash("#platform"), "landing");
  assert.equal(getRouteFromHash("#how-it-works"), "landing");
  assert.equal(getRouteFromHash("#architecture"), "landing");
  assert.equal(getRouteFromHash("#/app"), "app");
  assert.equal(getRouteFromHash("#/app/journeys"), "app");
  assert.equal(getRouteFromHash("#/app?view=notifications"), "app");
});

test("LandingPage renders required sections, illustrative labels, AWS architecture, and dashboard links", async () => {
  const { LandingPage } = await vite.ssrLoadModule(
    "/src/components/landing/LandingPage.jsx"
  );
  const { Sidebar } = await vite.ssrLoadModule(
    "/src/components/layout/Sidebar.jsx"
  );

  const html = renderToStaticMarkup(React.createElement(LandingPage));

  // Hero and CTAs
  assert.match(html, /TRAIN CONNECTION INTELLIGENCE/i);
  assert.match(html, /Know your connection risk before it(?:&#x27;|')s too late\./);
  assert.match(html, /href="#\/app"/);
  assert.match(html, /Open Dashboard/);
  assert.match(html, /Explore Platform/);

  // Explicit illustrative labels
  assert.match(html, /Illustrative scenario — not live data/i);
  assert.match(html, /Illustrative UI sample — not live data/i);

  // Core sections & steps
  assert.match(html, /id="how-it-works"/);
  assert.match(html, /Track/);
  assert.match(html, /Evaluate/);
  assert.match(html, /Monitor/);
  assert.match(html, /id="platform"/);
  assert.match(html, /Live Train Information/);
  assert.match(html, /Connection Risk Analysis/);
  assert.match(html, /Transfer Buffer Calculation/);
  assert.match(html, /Journey Monitoring/);
  assert.match(html, /Risk Decision Evidence &amp; Data Freshness/);
  assert.match(html, /Email Notification Integration/);

  // Actual deployed AWS architecture
  assert.match(html, /id="architecture"/);
  assert.match(html, /Amazon S3/);
  assert.match(html, /ECS Express Mode/);
  assert.match(html, /Amazon DynamoDB/);
  assert.match(html, /fog-mode-data/);
  assert.match(html, /Amazon EventBridge/);
  assert.match(html, /AWS Lambda/);
  assert.match(html, /Amazon SNS/);
  assert.match(html, /Amazon CloudWatch/);
  assert.match(html, /AWS Secrets Manager/);

  // Final CTA
  assert.match(html, /Make every connection count\./);

  // Dashboard sidebar return link
  const sidebarHtml = renderToStaticMarkup(
    React.createElement(Sidebar, {
      activeView: "overview",
      onNavigate: () => {},
      mobileOpen: false,
      onCloseMobile: () => {},
      counts: { activeJourneys: 0, totalNotifications: 0, failedNotifications: 0 },
    })
  );
  assert.match(sidebarHtml, /href="#\/"/);
  assert.match(sidebarHtml, /Back to Homepage/);
});

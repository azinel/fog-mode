import { useEffect, useState } from "react";
import "../../styles/landing.css";
import {
  BellIcon,
  FrostIcon,
  GridIcon,
  MenuIcon,
  TrainIcon,
} from "../icons/RailIcons.jsx";
import { RiskBadge } from "../ui/RiskBadge.jsx";
import { TimingBasisBadge } from "../ui/TimingBasisBadge.jsx";
import { DASHBOARD_HASH, HOME_HASH } from "../../utils/routing.js";

function CloseIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ShieldCheckIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M9 12l2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClockIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M12 7v5l3 2"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ActivityIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 12h4l2.5-6 4 12 2.5-6H21"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ArrowRightIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12h14m-5-5l5 5-5 5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StationNodeIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.8" />
      <path d="M2 12h6m8 0h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

const NAV_LINKS = [
  { href: "#platform", label: "Platform" },
  { href: "#how-it-works", label: "How It Works" },
  { href: "#architecture", label: "Architecture" },
];

const HOW_IT_WORKS_STEPS = [
  {
    number: "01",
    title: "Track",
    description:
      "Retrieve normalized live train status, schedules, and station board fallbacks through the RailCore API integration while handling upstream errors and timeouts.",
  },
  {
    number: "02",
    title: "Evaluate",
    description:
      "Calculate the available transfer window between incoming arrival and connecting departure, then compare it directly against your configured minimum buffer.",
  },
  {
    number: "03",
    title: "Monitor",
    description:
      "Re-evaluate active journeys using scheduled AWS EventBridge and Lambda monitoring, with DynamoDB lock protection and Amazon SNS email alerts for risk transitions.",
  },
];

const PLATFORM_CAPABILITIES = [
  {
    icon: TrainIcon,
    title: "Live Train Information",
    description:
      "Queries RailCore live train, schedule, and station endpoints, normalizing stop timings, delays, platforms, and freshness metadata without exposing API keys to the browser.",
  },
  {
    icon: ShieldCheckIcon,
    title: "Connection Risk Analysis",
    description:
      "Classifies every monitored interchange conservatively as SAFE, AT_RISK, MISSED, or UNKNOWN—never assuming missing delay data means a train is on time.",
  },
  {
    icon: ClockIcon,
    title: "Transfer Buffer Calculation",
    description:
      "Computes exact available transfer minutes and remaining buffer against each journey's configurable minimum transfer requirement.",
  },
  {
    icon: ActivityIcon,
    title: "Journey Monitoring",
    description:
      "Create, edit, pause, inspect, and manually trigger checks from the dashboard, backed by scheduled EventBridge + Lambda monitoring and a shared DynamoDB lock.",
  },
  {
    icon: GridIcon,
    title: "Risk Decision Evidence & Data Freshness",
    description:
      "Separates confirmed live, predicted, estimated, and scheduled timings, flags stale feeds or conflicting reports, and records a transition audit log per journey.",
  },
  {
    icon: BellIcon,
    title: "Email Notification Integration",
    description:
      "Dispatches transition alerts through Amazon SNS with deterministic deduplication, bounded retries, delivery receipts, and manual retry controls for failed notifications.",
  },
];

const SAMPLE_PREVIEW_ROWS = [
  {
    pair: "69188 → 12951",
    interchange: "RTM",
    minBuffer: "15 min",
    remaining: "-3 min",
    risk: "AT_RISK",
    timing: "confirmed_live",
  },
  {
    pair: "20962 → 19038",
    interchange: "BRC",
    minBuffer: "20 min",
    remaining: "+14 min",
    risk: "SAFE",
    timing: "confirmed_live",
  },
  {
    pair: "12954 → 12215",
    interchange: "KOTA",
    minBuffer: "15 min",
    remaining: "—",
    risk: "UNKNOWN",
    timing: "predicted",
  },
];

const ARCHITECTURE_LANES = [
  {
    label: "Frontend & API",
    nodes: [
      {
        service: "Amazon S3",
        title: "Static Frontend",
        desc: "Serves the React SPA bundle with hash-based routing (/ and /#/app).",
        accent: true,
      },
      {
        service: "ECS Express Mode",
        title: "Backend API",
        desc: "Runs the Node.js Express API for journeys, manual checks, notifications, and RailCore lookups.",
        accent: true,
      },
    ],
  },
  {
    label: "Scheduled Monitoring",
    nodes: [
      {
        service: "Amazon EventBridge",
        title: "Scheduled Rule",
        desc: "Triggers periodic monitoring cycles with retry disabled to prevent storms.",
      },
      {
        service: "AWS Lambda",
        title: "Monitoring Function",
        desc: "Node.js 22 runner executing one cycle per invocation with reserved concurrency of 1.",
        accent: true,
      },
    ],
  },
  {
    label: "Data & Secrets",
    nodes: [
      {
        service: "Amazon DynamoDB",
        title: "fog-mode-data",
        desc: "Single-table storage for journeys, transition events, notifications, and the distributed cycle lock.",
      },
      {
        service: "AWS Secrets Manager",
        title: "RailCore API Key",
        desc: "Stores the RailCore API credential reused by ECS and Lambda without committing secrets.",
      },
    ],
  },
  {
    label: "Alerts & Observability",
    nodes: [
      {
        service: "Amazon SNS",
        title: "Email Notifications",
        desc: "Publishes risk transition alerts to subscribed email endpoints with bounded retries.",
      },
      {
        service: "Amazon CloudWatch",
        title: "Structured Logs",
        desc: "Centralizes JSON logs from both ECS Express Mode and the monitoring Lambda function.",
      },
    ],
  },
];

const ARCHITECTURE_FLOWS = [
  "Browser → S3 (static assets) & ECS Express Mode (REST API)",
  "EventBridge scheduled rule → Lambda monitoring runner (1 cycle)",
  "ECS & Lambda ↔ DynamoDB (journeys, transitions, lock & receipts)",
  "ECS & Lambda ← Secrets Manager (RailCore API key injection)",
  "ECS & Lambda → SNS topic → confirmed email subscriptions",
  "ECS & Lambda → CloudWatch Logs (structured JSON telemetry)",
];

function scrollToSection(event, href) {
  if (!href.startsWith("#") || href.startsWith("#/")) {
    return;
  }
  const targetId = href.slice(1);
  const el = document.getElementById(targetId);
  if (!el) {
    return;
  }
  event.preventDefault();
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  el.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "start" });
  if (typeof window !== "undefined" && window.history?.replaceState) {
    window.history.replaceState(null, "", href);
  }
}

export function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return undefined;
    }
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  function handleSectionLink(event, href) {
    setMobileMenuOpen(false);
    scrollToSection(event, href);
  }

  return (
    <div className="lp-root">
      <a className="lp-skip-link" href="#lp-main">
        Skip to main content
      </a>

      {/* 1. Navigation */}
      <header className="lp-nav">
        <div className="lp-container lp-nav-inner">
          <a className="lp-brand" href={HOME_HASH} aria-label="Fog Mode home">
            <span className="lp-brand-mark" aria-hidden="true">
              <FrostIcon size={18} />
            </span>
            <span className="lp-brand-name">Fog Mode</span>
          </a>

          <nav className="lp-nav-links" aria-label="Landing navigation">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                className="lp-nav-link"
                href={link.href}
                onClick={(event) => handleSectionLink(event, link.href)}
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="lp-nav-actions">
            <a className="lp-btn lp-btn-primary lp-btn-sm" href={DASHBOARD_HASH}>
              Open Dashboard
              <ArrowRightIcon size={14} />
            </a>
          </div>

          <button
            type="button"
            className="lp-mobile-toggle"
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileMenuOpen}
            aria-controls="lp-mobile-menu"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? <CloseIcon size={18} /> : <MenuIcon size={18} />}
          </button>
        </div>

        <nav
          id="lp-mobile-menu"
          className={`lp-mobile-menu ${mobileMenuOpen ? "open" : ""}`}
          aria-label="Mobile navigation"
        >
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              className="lp-mobile-link"
              href={link.href}
              onClick={(event) => handleSectionLink(event, link.href)}
            >
              {link.label}
            </a>
          ))}
          <a
            className="lp-btn lp-btn-primary"
            href={DASHBOARD_HASH}
            style={{ marginTop: "6px" }}
            onClick={() => setMobileMenuOpen(false)}
          >
            Open Dashboard
            <ArrowRightIcon size={14} />
          </a>
        </nav>
      </header>

      <main id="lp-main">
        {/* 2. Hero */}
        <section className="lp-hero" aria-labelledby="lp-hero-title">
          <div className="lp-container lp-hero-grid">
            <div>
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                Train Connection Intelligence
              </p>
              <h1 id="lp-hero-title" className="lp-h1">
                Know your connection risk before it&apos;s too late.
              </h1>
              <p className="lp-hero-sub">
                Fog Mode monitors train delays through RailCore, calculates real
                transfer buffers at every interchange, and identifies potentially
                missed connections—while treating stale or predicted timings
                conservatively so uncertainty is never hidden.
              </p>

              <div className="lp-hero-ctas">
                <a className="lp-btn lp-btn-primary" href={DASHBOARD_HASH}>
                  Open Dashboard
                  <ArrowRightIcon size={15} />
                </a>
                <a
                  className="lp-btn"
                  href="#platform"
                  onClick={(event) => handleSectionLink(event, "#platform")}
                >
                  Explore Platform
                </a>
              </div>

              <div className="lp-hero-meta" aria-label="Core principles">
                <span className="lp-hero-meta-item">
                  <ShieldCheckIcon size={14} />
                  Conservative risk states
                </span>
                <span className="lp-hero-meta-item">
                  <ClockIcon size={14} />
                  Per-journey transfer buffers
                </span>
                <span className="lp-hero-meta-item">
                  <BellIcon size={14} />
                  Transition-based SNS alerts
                </span>
              </div>
            </div>

            <div
              className="lp-preview-card"
              role="region"
              aria-label="Illustrative connection risk scenario"
            >
              <div className="lp-preview-topbar">
                <span className="lp-preview-label">
                  <TrainIcon size={13} />
                  Connection Risk Preview
                </span>
                <span className="lp-illustrative-tag">
                  Illustrative scenario — not live data
                </span>
              </div>

              <div className="lp-route-stack">
                <div className="lp-route-node">
                  <div className="lp-node-left">
                    <span className="lp-node-icon" aria-hidden="true">
                      <TrainIcon size={15} />
                    </span>
                    <div>
                      <p className="lp-node-kicker">Incoming Train</p>
                      <p className="lp-node-title mono">Train 69188</p>
                      <div style={{ marginTop: "6px" }}>
                        <TimingBasisBadge type="confirmed_live" />
                      </div>
                    </div>
                  </div>
                  <div className="lp-node-right">
                    <span className="lp-node-time">18:18</span>
                    <span className="lp-node-delay">Delayed +18m</span>
                  </div>
                </div>

                <div className="lp-rail-segment" aria-hidden="true">
                  <span className="lp-rail-track" />
                  <span className="lp-rail-note">Arriving at interchange</span>
                </div>

                <div className="lp-route-node lp-route-node-interchange">
                  <div className="lp-node-left">
                    <span
                      className="lp-node-icon lp-node-icon-amber"
                      aria-hidden="true"
                    >
                      <StationNodeIcon size={16} />
                    </span>
                    <div>
                      <p className="lp-node-kicker">Interchange Station</p>
                      <p className="lp-node-title">RTM — Ratlam Junction</p>
                      <p className="lp-node-sub">Platform transfer window check</p>
                    </div>
                  </div>
                  <div className="lp-node-right">
                    <RiskBadge risk="AT_RISK" />
                  </div>
                </div>

                <div className="lp-rail-segment" aria-hidden="true">
                  <span className="lp-rail-track" />
                  <span className="lp-rail-note">Connecting departure</span>
                </div>

                <div className="lp-route-node">
                  <div className="lp-node-left">
                    <span className="lp-node-icon" aria-hidden="true">
                      <TrainIcon size={15} />
                    </span>
                    <div>
                      <p className="lp-node-kicker">Connecting Train</p>
                      <p className="lp-node-title mono">Train 12951</p>
                      <div style={{ marginTop: "6px" }}>
                        <TimingBasisBadge type="predicted" />
                      </div>
                    </div>
                  </div>
                  <div className="lp-node-right">
                    <span className="lp-node-time">18:30</span>
                    <span className="lp-node-delay lp-node-ontime">
                      On schedule
                    </span>
                  </div>
                </div>
              </div>

              <div className="lp-buffer-bar-box">
                <div className="lp-buffer-row">
                  <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                    Transfer Buffer
                  </span>
                  <span className="mono" style={{ color: "var(--risk-at-risk-text)" }}>
                    -3 min shortfall
                  </span>
                </div>
                <div className="lp-buffer-track" aria-hidden="true">
                  <div className="lp-buffer-fill" />
                </div>
                <div className="lp-buffer-stats">
                  <div>
                    <span className="lp-buffer-stat-label">Available</span>
                    <span className="lp-buffer-stat-val">12 min</span>
                  </div>
                  <div>
                    <span className="lp-buffer-stat-label">Required</span>
                    <span className="lp-buffer-stat-val">15 min</span>
                  </div>
                  <div>
                    <span className="lp-buffer-stat-label">Remaining</span>
                    <span
                      className="lp-buffer-stat-val"
                      style={{ color: "var(--risk-at-risk-text)" }}
                    >
                      -3 min
                    </span>
                  </div>
                </div>
              </div>

              <p className="lp-preview-footnote">
                Example values illustrate how Fog Mode computes transfer buffers
                and classifies connection risk.
              </p>
            </div>
          </div>
        </section>

        {/* 3. Product Preview */}
        <section
          className="lp-section lp-section-border"
          aria-labelledby="lp-preview-title"
        >
          <div className="lp-container">
            <div className="lp-section-header">
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                Product Preview
              </p>
              <h2 id="lp-preview-title" className="lp-h2">
                Clarity across every monitored connection.
              </h2>
              <p className="lp-lead">
                Inspect active journeys, spot at-risk connections, check remaining
                transfer buffers, and verify monitoring status in one focused
                workspace.
              </p>
            </div>

            <div className="lp-mock-shell">
              <div className="lp-mock-chrome">
                <span className="lp-chrome-dots" aria-hidden="true">
                  <span className="lp-chrome-dot" />
                  <span className="lp-chrome-dot" />
                  <span className="lp-chrome-dot" />
                </span>
                <span className="lp-chrome-title">
                  Fog Mode Workspace · Overview
                </span>
                <span className="lp-illustrative-tag">
                  Illustrative UI sample — not live data
                </span>
              </div>

              <div className="lp-mock-body">
                <div className="lp-mock-kpis">
                  <div className="lp-mock-kpi">
                    <p className="lp-mock-kpi-label">Active Journeys</p>
                    <p className="lp-mock-kpi-value">Monitored Pairs</p>
                    <p className="lp-mock-kpi-sub">
                      Create, pause, or archive anytime
                    </p>
                  </div>
                  <div className="lp-mock-kpi">
                    <p className="lp-mock-kpi-label">At-Risk Connections</p>
                    <p
                      className="lp-mock-kpi-value"
                      style={{ color: "var(--risk-at-risk-text)" }}
                    >
                      Buffer Flagged
                    </p>
                    <p className="lp-mock-kpi-sub">
                      Highlighted before departure
                    </p>
                  </div>
                  <div className="lp-mock-kpi">
                    <p className="lp-mock-kpi-label">Remaining Buffer</p>
                    <p
                      className="lp-mock-kpi-value"
                      style={{ color: "var(--accent-ice)" }}
                    >
                      Available − Min
                    </p>
                    <p className="lp-mock-kpi-sub">
                      Compared per interchange
                    </p>
                  </div>
                  <div className="lp-mock-kpi">
                    <p className="lp-mock-kpi-label">Monitoring Status</p>
                    <p className="lp-mock-kpi-value">Scheduled + Manual</p>
                    <p className="lp-mock-kpi-sub">
                      EventBridge runner or Run Check
                    </p>
                  </div>
                </div>

                <div className="lp-mock-table-wrap">
                  <table className="lp-mock-table">
                    <caption className="lp-skip-link">
                      Illustrative sample table of monitored train pairs
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Train Pair</th>
                        <th scope="col">Interchange</th>
                        <th scope="col">Min Buffer</th>
                        <th scope="col">Remaining Buffer</th>
                        <th scope="col">Timing Evidence</th>
                        <th scope="col">Risk State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {SAMPLE_PREVIEW_ROWS.map((row) => (
                        <tr key={row.pair}>
                          <td className="mono">{row.pair}</td>
                          <td className="mono">{row.interchange}</td>
                          <td className="mono">{row.minBuffer}</td>
                          <td className="mono">{row.remaining}</td>
                          <td>
                            <TimingBasisBadge type={row.timing} />
                          </td>
                          <td>
                            <RiskBadge risk={row.risk} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="lp-mock-note">
                  <span>
                    Sample rows demonstrate interface layout and risk states only.
                  </span>
                  <a className="lp-nav-link" href={DASHBOARD_HASH}>
                    Open live dashboard →
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. The Problem */}
        <section
          className="lp-section lp-section-border"
          aria-labelledby="lp-problem-title"
        >
          <div className="lp-container lp-problem-grid">
            <div>
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                The Problem
              </p>
              <h2 id="lp-problem-title" className="lp-h2">
                A small delay on the first leg can break the entire connection.
              </h2>
              <p className="lp-lead">
                Static timetables show scheduled buffers, not the reality of a
                delayed inbound train. When fog or congestion pushes arrival
                times back, transfer windows compress fast.
              </p>

              <ul className="lp-problem-points">
                <li className="lp-problem-point">
                  <ClockIcon size={16} />
                  <span>
                    <strong>Shrinking transfer windows:</strong> Even a modest
                    arrival delay eats directly into platform-change margin.
                  </span>
                </li>
                <li className="lp-problem-point">
                  <ShieldCheckIcon size={16} />
                  <span>
                    <strong>False certainty is risky:</strong> Treating missing
                    or predicted delay values as zero masks missed-connection
                    exposure.
                  </span>
                </li>
                <li className="lp-problem-point">
                  <ActivityIcon size={16} />
                  <span>
                    <strong>Manual polling doesn&apos;t scale:</strong> Checking
                    two trains repeatedly across a long journey misses sudden
                    risk transitions.
                  </span>
                </li>
              </ul>
            </div>

            <div
              className="lp-problem-visual"
              role="region"
              aria-label="Comparison of scheduled versus delayed transfer window"
            >
              <div className="lp-timeline-compare">
                <div className="lp-compare-header">
                  <span className="lp-compare-title">Scheduled Window</span>
                  <span className="mono" style={{ color: "var(--accent-ice)" }}>
                    30 min gap
                  </span>
                </div>
                <div className="lp-compare-track">
                  <div className="lp-compare-leg">
                    <TrainIcon size={14} />
                    <span>Arrival 18:00</span>
                    <span className="lp-compare-line" aria-hidden="true" />
                  </div>
                  <span className="lp-compare-gap">Interchange · 30m</span>
                  <div className="lp-compare-leg lp-compare-leg-right">
                    <span className="lp-compare-line" aria-hidden="true" />
                    <span>Departs 18:30</span>
                    <TrainIcon size={14} />
                  </div>
                </div>
              </div>

              <div className="lp-timeline-compare">
                <div className="lp-compare-header">
                  <span className="lp-compare-title">After Inbound Delay (+18m)</span>
                  <span
                    className="mono"
                    style={{ color: "var(--risk-at-risk-text)" }}
                  >
                    12 min left
                  </span>
                </div>
                <div className="lp-compare-track">
                  <div className="lp-compare-leg">
                    <TrainIcon size={14} />
                    <span>Arrival 18:18</span>
                    <span
                      className="lp-compare-line lp-compare-line-delayed"
                      aria-hidden="true"
                    />
                  </div>
                  <span className="lp-compare-gap lp-compare-gap-risk">
                    Interchange · 12m
                  </span>
                  <div className="lp-compare-leg lp-compare-leg-right">
                    <span className="lp-compare-line" aria-hidden="true" />
                    <span>Departs 18:30</span>
                    <TrainIcon size={14} />
                  </div>
                </div>
              </div>

              <p className="lp-preview-footnote" style={{ marginTop: 0 }}>
                Illustrative comparison: when required minimum transfer time is
                15 minutes, the delayed arrival crosses below the safe buffer
                threshold and triggers an <span className="mono">AT_RISK</span>{" "}
                transition.
              </p>
            </div>
          </div>
        </section>

        {/* 5. How It Works */}
        <section
          id="how-it-works"
          className="lp-section lp-section-border"
          aria-labelledby="lp-how-title"
        >
          <div className="lp-container">
            <div className="lp-section-header lp-section-header-center">
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                How It Works
              </p>
              <h2 id="lp-how-title" className="lp-h2">
                Three steps from train feed to risk alert.
              </h2>
              <p className="lp-lead">
                Every active journey follows the same deterministic evaluation
                and monitoring pipeline.
              </p>
            </div>

            <div className="lp-steps-grid">
              {HOW_IT_WORKS_STEPS.map((step) => (
                <article key={step.number} className="lp-step-card">
                  <div className="lp-step-num">
                    <span>{step.number}</span>
                    <span className="lp-step-line" aria-hidden="true" />
                  </div>
                  <h3 className="lp-step-title">{step.title}</h3>
                  <p className="lp-step-desc">{step.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 6. Platform Capabilities */}
        <section
          id="platform"
          className="lp-section lp-section-border"
          aria-labelledby="lp-platform-title"
        >
          <div className="lp-container">
            <div className="lp-section-header">
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                Platform Capabilities
              </p>
              <h2 id="lp-platform-title" className="lp-h2">
                Built around conservative safety evaluation.
              </h2>
              <p className="lp-lead">
                Every capability in Fog Mode is designed to keep transfer math,
                data freshness, and alert delivery transparent.
              </p>
            </div>

            <div className="lp-features-grid">
              {PLATFORM_CAPABILITIES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <article key={feature.title} className="lp-feature-card">
                    <span className="lp-feature-icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <h3 className="lp-feature-title">{feature.title}</h3>
                    <p className="lp-feature-desc">{feature.description}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7. AWS Architecture */}
        <section
          id="architecture"
          className="lp-section lp-section-border"
          aria-labelledby="lp-arch-title"
        >
          <div className="lp-container">
            <div className="lp-section-header">
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                AWS Architecture
              </p>
              <h2 id="lp-arch-title" className="lp-h2">
                Event-driven monitoring on AWS.
              </h2>
              <p className="lp-lead">
                Deployed in <span className="mono">ap-southeast-2</span> using
                managed AWS services for static hosting, API requests, scheduled
                evaluation, storage, secrets, alerts, and logs.
              </p>
            </div>

            <div
              className="lp-arch-shell"
              role="region"
              aria-label="Fog Mode AWS architecture diagram"
            >
              <div className="lp-arch-region-bar">
                <span>AWS Region · ap-southeast-2</span>
                <span>Shared DynamoDB lock prevents ECS / Lambda overlap</span>
              </div>

              <div className="lp-arch-grid">
                {ARCHITECTURE_LANES.map((lane) => (
                  <div key={lane.label} className="lp-arch-lane">
                    <p className="lp-arch-lane-label">{lane.label}</p>
                    {lane.nodes.map((node) => (
                      <div
                        key={node.service}
                        className={`lp-arch-node ${
                          node.accent ? "lp-arch-node-accent" : ""
                        }`}
                      >
                        <span className="lp-arch-service">{node.service}</span>
                        <h3 className="lp-arch-node-title">{node.title}</h3>
                        <p className="lp-arch-node-desc">{node.desc}</p>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              <div className="lp-arch-flows" aria-label="Service data flows">
                {ARCHITECTURE_FLOWS.map((flow) => (
                  <div key={flow} className="lp-arch-flow">
                    <span className="lp-arch-arrow" aria-hidden="true">
                      •
                    </span>
                    <span>{flow}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 8. Final CTA */}
        <section className="lp-section lp-section-border" aria-labelledby="lp-cta-title">
          <div className="lp-container">
            <div className="lp-cta-card">
              <p className="lp-eyebrow">
                <span className="lp-eyebrow-dot" aria-hidden="true" />
                Ready to monitor
              </p>
              <h2 id="lp-cta-title" className="lp-cta-title">
                Make every connection count.
              </h2>
              <p className="lp-cta-sub">
                Add your train pairs, set your minimum transfer buffers, and let
                Fog Mode watch for risk transitions across every leg.
              </p>
              <div className="lp-cta-actions">
                <a className="lp-btn lp-btn-primary" href={DASHBOARD_HASH}>
                  Open Dashboard
                  <ArrowRightIcon size={15} />
                </a>
                <a
                  className="lp-btn"
                  href="#architecture"
                  onClick={(event) => handleSectionLink(event, "#architecture")}
                >
                  Review Architecture
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div>
            <a className="lp-brand" href={HOME_HASH}>
              <span className="lp-brand-mark" aria-hidden="true">
                <FrostIcon size={16} />
              </span>
              <span className="lp-brand-name">Fog Mode</span>
            </a>
            <p className="lp-footer-note">
              Train connection intelligence with conservative risk evaluation.
            </p>
          </div>

          <nav className="lp-footer-links" aria-label="Footer navigation">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                className="lp-nav-link"
                href={link.href}
                onClick={(event) => handleSectionLink(event, link.href)}
              >
                {link.label}
              </a>
            ))}
            <a className="lp-nav-link" href={DASHBOARD_HASH}>
              Open Dashboard
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;

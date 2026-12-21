export function TrainIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="5" y="3" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="1.7" />
      <path d="M5 11h14M9 3v8m6-8v8" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8.5" cy="14" r="1" fill="currentColor" />
      <circle cx="15.5" cy="14" r="1" fill="currentColor" />
      <path d="M8 17l-2 4m10-4l2 4M7 20h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function FrostIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2v20M3.34 7l17.32 10M20.66 7L3.34 17"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5M5 10l2.5-1.5L6.5 5.5M19 10l-2.5-1.5 1-3"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BellIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M18 8a6 6 0 10-12 0c0 7-3 8-3 8h18s-3-1-3-8zM13.73 20a2 2 0 01-3.46 0"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GridIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
      <rect x="13" y="13" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

export function MenuIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function ArrowRightIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12h14m-5-5l5 5-5 5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function WinterRailHeroArt() {
  return (
    <svg viewBox="0 0 360 130" fill="none" aria-hidden="true" style={{ width: "100%", height: "auto" }}>
      <defs>
        <linearGradient id="fogGlow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="railBeam" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.05" />
          <stop offset="55%" stopColor="#67e8f9" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.15" />
        </linearGradient>
      </defs>

      {/* Misty winter horizon */}
      <path
        d="M0 95 Q65 62 145 84 T290 74 T360 88 L360 130 L0 130 Z"
        fill="url(#fogGlow)"
      />
      <path
        d="M0 95 Q65 62 145 84 T290 74 T360 88"
        stroke="rgba(148, 184, 218, 0.22)"
        strokeWidth="1"
      />

      {/* Subtle frost particles */}
      <circle cx="52" cy="28" r="1.5" fill="#67e8f9" fillOpacity="0.45" />
      <circle cx="118" cy="18" r="1" fill="#bae6fd" fillOpacity="0.35" />
      <circle cx="188" cy="34" r="1.6" fill="#67e8f9" fillOpacity="0.4" />
      <circle cx="256" cy="22" r="1.2" fill="#e0f2fe" fillOpacity="0.35" />
      <circle cx="318" cy="38" r="1.4" fill="#67e8f9" fillOpacity="0.4" />

      {/* Railway track with sleeper ties */}
      <line x1="12" y1="106" x2="348" y2="106" stroke="url(#railBeam)" strokeWidth="2" />
      <line x1="12" y1="112" x2="348" y2="112" stroke="rgba(148, 184, 218, 0.22)" strokeWidth="1" />
      <path
        d="M28 106v7M52 106v7M76 106v7M100 106v7M124 106v7M148 106v7M172 106v7M196 106v7M220 106v7M244 106v7M268 106v7M292 106v7M316 106v7"
        stroke="rgba(148, 184, 218, 0.2)"
        strokeWidth="1.2"
      />

      {/* Minimal express train silhouette */}
      <path
        d="M66 101 L66 78 C66 75 68 73 71 73 L148 73 L148 101 Z"
        fill="rgba(18, 34, 58, 0.9)"
        stroke="rgba(148, 184, 218, 0.35)"
        strokeWidth="1.2"
      />
      <path
        d="M154 101 L154 73 L244 73 C257 73 272 84 278 96 C280 99 278 101 274 101 Z"
        fill="rgba(22, 42, 70, 0.95)"
        stroke="rgba(103, 232, 249, 0.55)"
        strokeWidth="1.4"
      />
      {/* Coach windows */}
      <rect x="76" y="79" width="16" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.22" />
      <rect x="98" y="79" width="16" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.22" />
      <rect x="120" y="79" width="16" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.22" />
      <rect x="164" y="79" width="18" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.28" />
      <rect x="188" y="79" width="18" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.28" />
      <rect x="212" y="79" width="18" height="8" rx="1.5" fill="#67e8f9" fillOpacity="0.28" />
      {/* Locomotive windshield + icy headlamp */}
      <path d="M238 78 L254 78 L266 90 L238 90 Z" fill="#67e8f9" fillOpacity="0.38" />
      <circle cx="274" cy="96" r="2.2" fill="#67e8f9" />
    </svg>
  );
}

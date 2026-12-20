/**
 * Lightweight hash-based route selector for S3 static website hosting.
 * Maps "#/app" (and nested "#/app/..." paths) to the dashboard, and everything
 * else (including "/", "#/", and landing-page section anchors) to the landing page.
 */
export function getRouteFromHash(hash = "") {
  const value = typeof hash === "string" ? hash.trim() : "";
  if (
    value === "#/app" ||
    value.startsWith("#/app/") ||
    value.startsWith("#/app?")
  ) {
    return "app";
  }
  return "landing";
}

export const DASHBOARD_HASH = "#/app";
export const HOME_HASH = "#/";

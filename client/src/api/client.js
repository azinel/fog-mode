export class ApiError extends Error {
  constructor(message, { status = 0, code = "NETWORK_ERROR", details = [], requestId = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

function getDefaultBaseUrl() {
  try {
    return (import.meta.env?.VITE_API_BASE_URL || "").replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function buildQuery(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

/**
 * Creates a centralized API client matching Fog Mode backend contracts.
 */
export function createApiClient({
  baseUrl = getDefaultBaseUrl(),
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");

  async function request(path, { method = "GET", body, signal } = {}) {
    const url = `${cleanBase}${path}`;
    const headers = { Accept: "application/json" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (err) {
      throw new ApiError(
        err?.name === "AbortError"
          ? "Request timed out"
          : "Unable to reach Fog Mode server. Check that the backend is running.",
        { code: "NETWORK_ERROR" }
      );
    }

    let payload = null;
    const rawText = await response.text();
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const apiErr = payload?.error;
      throw new ApiError(
        apiErr?.message || `Request failed with status ${response.status}`,
        {
          status: response.status,
          code: apiErr?.code || "API_ERROR",
          details: Array.isArray(apiErr?.details) ? apiErr.details : [],
          requestId: apiErr?.requestId || response.headers.get("x-request-id"),
        }
      );
    }

    return payload;
  }

  return {
    getHealth() {
      return request("/health");
    },

    async listJourneys(filters = {}) {
      const res = await request(`/api/v1/journeys${buildQuery(filters)}`);
      return res.data;
    },

    async createJourney(payload) {
      const res = await request("/api/v1/journeys", {
        method: "POST",
        body: payload,
      });
      return res.data;
    },

    async getJourney(id, { includeRisk = false } = {}) {
      const res = await request(
        `/api/v1/journeys/${encodeURIComponent(id)}${buildQuery({
          includeRisk: includeRisk ? "true" : undefined,
        })}`
      );
      return res.data;
    },

    async updateJourney(id, payload) {
      const res = await request(`/api/v1/journeys/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: payload,
      });
      return res.data;
    },

    async syncJourneySubscription(id) {
      const res = await request(
        `/api/v1/journeys/${encodeURIComponent(id)}/subscription/sync`,
        { method: "POST" }
      );
      return res.data;
    },

    async deleteJourney(id) {
      const res = await request(`/api/v1/journeys/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      return res.data;
    },

    async getTrainLive(trainNumber) {
      const res = await request(
        `/api/v1/trains/${encodeURIComponent(trainNumber)}/live`
      );
      return res.data;
    },

    async getTrainSchedule(trainNumber) {
      const res = await request(
        `/api/v1/trains/${encodeURIComponent(trainNumber)}/schedule`
      );
      return res.data;
    },

    async getMonitoringStatus() {
      const res = await request("/api/v1/monitoring/status");
      return res.data;
    },

    async runMonitoringCycle(force = false) {
      const res = await request("/api/v1/monitoring/run", {
        method: "POST",
        body: { force },
      });
      return res.data;
    },

    async listMonitoringEvents(filters = {}) {
      const res = await request(`/api/v1/monitoring/events${buildQuery(filters)}`);
      return res.data;
    },

    async listNotifications(filters = {}) {
      const res = await request(`/api/v1/notifications${buildQuery(filters)}`);
      return res.data;
    },

    async getNotification(id) {
      const res = await request(`/api/v1/notifications/${encodeURIComponent(id)}`);
      return res.data;
    },

    async retryNotification(id) {
      const res = await request(
        `/api/v1/notifications/${encodeURIComponent(id)}/retry`,
        { method: "POST" }
      );
      return res.data;
    },
  };
}

export const apiClient = createApiClient();

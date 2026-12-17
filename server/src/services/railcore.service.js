import {
  NotFoundError,
  ServiceUnavailableError,
  UpstreamError,
  UpstreamRateLimitError,
} from "../utils/errors.js";
import {
  normalizeStationLive,
  normalizeTrainLive,
  normalizeTrainSchedule,
} from "./railcore.normalizer.js";

function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isInteger(seconds) && seconds > 0 ? seconds : null;
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    const diffSeconds = Math.ceil((parsedDate - Date.now()) / 1000);
    return diffSeconds > 0 ? diffSeconds : null;
  }
  return null;
}

function isTimeoutError(err) {
  return err?.name === "TimeoutError" || err?.name === "AbortError";
}

/**
 * RailCore API client service.
 * Uses centralized configuration, keeps API keys internal, handles upstream failures,
 * and normalizes responses without altering predicted vs confirmed live semantics.
 */
export function createRailcoreService({ config, fetchImpl = fetch, logger }) {
  async function requestJson(path) {
    if (!config?.railcoreKey) {
      throw new ServiceUnavailableError(
        "RailCore service is not configured",
        "RAILCORE_NOT_CONFIGURED"
      );
    }

    const url = `${config.railcoreBaseUrl}${path}`;
    let response;
    let rawText;

    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          "X-RailCore-Key": config.railcoreKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(config.railcoreTimeoutMs),
      });
      rawText = await response.text();
    } catch (err) {
      if (isTimeoutError(err)) {
        logger?.warn("RailCore upstream request timed out", { path });
        throw new UpstreamError(
          "RailCore upstream request timed out",
          504,
          "UPSTREAM_TIMEOUT"
        );
      }

      logger?.error("RailCore upstream request failed", { path, err });
      throw new UpstreamError(
        "Unable to reach RailCore service",
        502,
        "UPSTREAM_UNREACHABLE"
      );
    }

    if (!response.ok) {
      logger?.warn("RailCore returned non-OK status", {
        path,
        upstreamStatus: response.status,
      });

      if (response.status === 404) {
        throw new NotFoundError("Requested RailCore resource was not found");
      }

      if (response.status === 429) {
        const retryAfterSeconds = parseRetryAfterSeconds(
          response.headers?.get?.("retry-after")
        );
        throw new UpstreamRateLimitError(
          "RailCore upstream rate limit exceeded",
          retryAfterSeconds
        );
      }

      if (response.status === 401 || response.status === 403) {
        logger?.error("RailCore upstream authentication/authorization rejected", {
          path,
          upstreamStatus: response.status,
        });
        throw new UpstreamError(
          "RailCore upstream request failed",
          502,
          "UPSTREAM_AUTH_ERROR"
        );
      }

      if (response.status >= 500) {
        throw new UpstreamError(
          "RailCore upstream service error",
          response.status === 503 ? 503 : 502,
          "UPSTREAM_SERVER_ERROR"
        );
      }

      throw new UpstreamError(
        "RailCore upstream request failed",
        502,
        "UPSTREAM_ERROR"
      );
    }

    if (!rawText || !rawText.trim()) {
      logger?.warn("RailCore returned empty response body", {
        path,
        upstreamStatus: response.status,
      });
      throw new UpstreamError(
        "Invalid response received from RailCore service",
        502,
        "UPSTREAM_INVALID_RESPONSE"
      );
    }

    try {
      return JSON.parse(rawText);
    } catch {
      logger?.warn("RailCore returned invalid JSON", {
        path,
        upstreamStatus: response.status,
      });
      throw new UpstreamError(
        "Invalid response received from RailCore service",
        502,
        "UPSTREAM_INVALID_RESPONSE"
      );
    }
  }

  return {
    async getTrainSchedule(trainNumber) {
      const payload = await requestJson(
        `/trains/${encodeURIComponent(trainNumber)}/schedule`
      );
      return normalizeTrainSchedule(payload, trainNumber);
    },

    async getTrainLive(trainNumber) {
      const payload = await requestJson(
        `/trains/${encodeURIComponent(trainNumber)}/live`
      );
      return normalizeTrainLive(payload, trainNumber);
    },

    async getStationLive(stationCode) {
      const normalizedCode = String(stationCode).trim().toUpperCase();
      const payload = await requestJson(
        `/stations/${encodeURIComponent(normalizedCode)}/live`
      );
      return normalizeStationLive(payload, normalizedCode);
    },
  };
}

import {
  NotFoundError,
  ServiceUnavailableError,
  UpstreamError,
} from "../utils/errors.js";

/**
 * RailCore API client service.
 * Keeps API keys internal and translates upstream failures without exposing secrets.
 */
export function createRailcoreService({ config, fetchImpl = fetch, logger }) {
  async function request(path) {
    if (!config.railcoreKey) {
      throw new ServiceUnavailableError(
        "RailCore service is not configured",
        "RAILCORE_NOT_CONFIGURED"
      );
    }

    const url = `${config.railcoreBaseUrl}${path}`;
    let response;

    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: {
          "X-RailCore-Key": config.railcoreKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(config.railcoreTimeoutMs),
      });
    } catch (err) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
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

    let payload;
    try {
      payload = await response.json();
    } catch {
      logger?.warn("RailCore returned non-JSON response", {
        path,
        status: response.status,
      });
      throw new UpstreamError(
        "Invalid response received from RailCore service",
        502,
        "UPSTREAM_INVALID_RESPONSE"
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

      throw new UpstreamError(
        "RailCore upstream request failed",
        502,
        "UPSTREAM_ERROR"
      );
    }

    return payload?.data ?? payload;
  }

  return {
    getTrainLive(trainNumber) {
      return request(`/trains/${encodeURIComponent(trainNumber)}/live`);
    },
    getTrainSchedule(trainNumber) {
      return request(`/trains/${encodeURIComponent(trainNumber)}/schedule`);
    },
    getStationLive(stationCode) {
      return request(`/stations/${encodeURIComponent(stationCode)}/live`);
    },
  };
}

const configuredBase = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
export const API_BASE_URL = configuredBase.trim().replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class ApiConnectionError extends Error {
  constructor() {
    super(
      `The browser could not complete its connection to the API at ${API_BASE_URL}. ` +
      "This may be caused by a network issue, CORS rejection, or a request timeout.",
    );
    this.name = "ApiConnectionError";
  }
}

export async function apiRequest(path, { token, ...options } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }
    throw new ApiConnectionError();
  }

  const rawBody = await response.text();
  let data = null;
  if (rawBody) {
    try {
      data = JSON.parse(rawBody);
    } catch {
      data = rawBody;
    }
  }

  if (!response.ok) {
    const detail = typeof data === "object" && data !== null ? data.detail : null;
    const message = Array.isArray(detail)
      ? detail.map((item) => item.msg).join(", ")
      : detail || `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return data;
}

export async function runResearchRequest(path, body, token) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 120_000);
  try {
    return await apiRequest(path, {
      method: "POST",
      body: JSON.stringify(body),
      token,
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("This research is taking longer than expected.");
      timeoutError.name = "AbortError";
      throw timeoutError;
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

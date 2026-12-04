import { offlineRead } from "./offlineGrades.js";

export const SESSION_ENDED_EVENT = "pedagoclick:session-ended";

class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function api(path, options = {}) {
  try {
    return await request(path, options);
  } catch (error) {
    if (options.token && !options.requirePrimary && !options.signal?.aborted &&
        (!options.method || options.method === "GET") &&
        (!error.status || [502, 503, 504].includes(error.status))) {
      const cached = await offlineRead(path, options.token);
      if (cached !== undefined) return cached;
    }
    throw error;
  }
}

async function request(path, { token, method = "GET", body, signal, requirePrimary } = {}) {
  const base = import.meta.env.VITE_API_URL?.replace(/\/+$/, "") ?? "";

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const timeLimit = AbortSignal.timeout(12000);
  let response;
  try {
    response = await fetch(`${base}/api${path}`, {
      method, headers, signal: signal ? AbortSignal.any([signal, timeLimit]) : timeLimit, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Could not reach Pedagoclick. Check your connection and try again.", { cause: error });
  }
  const backupAt = response.headers.get("X-Pedagoclick-Backup-At");
  if (requirePrimary && backupAt) throw new ApiError(503, "Reconnect to the main database before preparing offline.");
  if (backupAt) window.dispatchEvent(new CustomEvent("pedagoclick:backup", { detail: backupAt }));
  else if (path === "/auth/me") window.dispatchEvent(new CustomEvent("pedagoclick:backup", { detail: null }));
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && token) {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: token }));
    }
    throw new ApiError(response.status, data?.error ?? `Request failed (HTTP ${response.status}).`, data);
  }
  if (data === null) throw new Error("The server returned an unreadable response. Try again.");
  return data;
}

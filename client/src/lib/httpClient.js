export const SESSION_ENDED_EVENT = "pedagoclick:session-ended";

class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function api(path, { token, method = "GET", body, signal } = {}) {
  const base = import.meta.env.VITE_API_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("Set VITE_API_URL in client/.env.");

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(`${base}/api${path}`, {
      method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Could not reach Pedagoclick. Check your connection and try again.", { cause: error });
  }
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

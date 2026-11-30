import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { token, method = "GET", body, signal } = {}) {
  const base = import.meta.env.VITE_API_URL?.replace(/\/+$/, "");
  if (!base) throw new Error("Set VITE_API_URL in client/.env.");

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(`${base}/api${path}`, {
    method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && token) {
      window.dispatchEvent(new CustomEvent("pedagoclick:session-ended", { detail: token }));
    }
    throw new ApiError(response.status, data?.error ?? `Request failed (HTTP ${response.status}).`);
  }
  return data;
}

export function useApi(path, token, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { token, signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ path, token, revision, data, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ path, token, revision, data: null, error });
      });
    return () => controller.abort();
  }, [path, token, revision]);

  if (!path) return { data: null, error: null, loading: false };
  if (!result || result.path !== path || result.token !== token || result.revision !== revision) {
    return { data: null, error: null, loading: true };
  }
  return { data: result.data, error: result.error, loading: false };
}

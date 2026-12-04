import { useEffect, useState } from "react";
import { api } from "../lib/httpClient.js";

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
    return { data: null, previousData: result?.token === token ? result?.data : null, error: null, loading: true };
  }
  return { data: result.data, error: result.error, loading: false };
}

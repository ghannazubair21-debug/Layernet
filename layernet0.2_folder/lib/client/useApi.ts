"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiRequest } from "./api";

export type ApiState<T> =
  | { status: "loading"; data: null; error: null }
  | { status: "error"; data: null; error: ApiError }
  | { status: "ready"; data: T; error: null };

/** Loads one GET endpoint with loading / error / ready states and a retry function. */
export function useApi<T>(path: string | null): ApiState<T> & { retry: () => void } {
  const [state, setState] = useState<ApiState<T>>({ status: "loading", data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [lastKey, setLastKey] = useState(`${path}|${attempt}`);

  // Reset to loading when the path or attempt changes (state adjusted during render).
  const key = `${path}|${attempt}`;
  if (key !== lastKey) {
    setLastKey(key);
    setState({ status: "loading", data: null, error: null });
  }

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    apiRequest<T>(path, { signal: controller.signal })
      .then((data) => setState({ status: "ready", data, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", data: null, error: error instanceof ApiError ? error : new ApiError(0, "Unexpected error.") });
      });
    return () => controller.abort();
  }, [path, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, retry };
}

"use client";

/** Browser-side API client. Every call goes to this app's own backend (same origin, session cookie). */
export type FieldIssue = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: FieldIssue[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const NETWORK_MESSAGE = "The server could not be reached. Check that the app is running and try again.";

export async function apiRequest<T>(path: string, init: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: init.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, NETWORK_MESSAGE);
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON error page (e.g. a crashed server); handled below.
  }
  if (!response.ok) {
    const body = (payload ?? {}) as { error?: unknown; issues?: unknown };
    const message = typeof body.error === "string" ? body.error : `The request failed (HTTP ${response.status}).`;
    const issues = Array.isArray(body.issues) ? (body.issues as FieldIssue[]) : [];
    if (response.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
      // Session ended: send the user to sign in and back here afterwards.
      // A full page load on purpose: it discards every cached signed-in page and re-runs the server session check.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    }
    throw new ApiError(response.status, message, issues);
  }
  return payload as T;
}

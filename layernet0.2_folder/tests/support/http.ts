/** Builds Request objects the way a same-origin browser on the local demo server sends them. */
export const ORIGIN = "http://127.0.0.1:3040";

export function apiRequest(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string | null; headers?: Record<string, string>; rawBody?: string } = {},
): Request {
  const headers: Record<string, string> = { host: "127.0.0.1:3040", ...init.headers };
  if (init.cookie) headers.cookie = init.cookie;
  const method = init.method ?? "GET";
  if (method !== "GET") {
    headers.origin ??= ORIGIN;
    headers["sec-fetch-site"] ??= "same-origin";
  }
  if (init.body !== undefined || init.rawBody !== undefined) headers["content-type"] ??= "application/json";
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: init.rawBody ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
  });
}

/** The name=value pair from a Set-Cookie header, as a browser would send it back. */
export function cookieFrom(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0];
}

/**
 * User-facing text for assistant request failures. Kept apart from the chat
 * components so pages can use it without loading the AI SDK.
 */
export const GENERIC_ERROR_DETAIL =
  "The assistant could not generate a response. You can retry this request or ask another question.";

/**
 * The chat route returns fixed, non-sensitive JSON messages such as `{"error":"Chat service is busy. Retry shortly."}`
 * for 4xx/5xx responses, and encodes mid-stream provider failures (timeout, quota, outage) the same way.
 * Show that message when present so the analyst knows whether retrying can help.
 */
export function describeChatError(error: Error | undefined): string {
  if (!error?.message) return GENERIC_ERROR_DETAIL;
  try {
    const parsed: unknown = JSON.parse(error.message);
    if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error.trim().slice(0, 200);
    }
  } catch {
    // Not a JSON route error (e.g. a network or stream failure); fall back to the generic text.
  }
  return GENERIC_ERROR_DETAIL;
}

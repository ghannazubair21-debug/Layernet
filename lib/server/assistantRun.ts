import { google, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import {
  consumeStream,
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import type { ChatMessageMetadata } from "@/lib/chatOutcome";
import { GEMINI_MODEL_ID, GEMINI_MODEL_SETTINGS } from "@/lib/ai-config";
import type { RequestPrincipal } from "@/lib/server/auth/requestAccess";
import {
  CHAT_ERROR_MESSAGES,
  describeProviderError,
  encodeStreamError,
  errorChunkStream,
  surfaceTimeoutAborts,
} from "@/lib/server/chatErrors";
import { acquireChatSlot } from "@/lib/server/chatSlots";
import { withStallRetry } from "@/lib/server/chatStream";
import { getDatabase } from "@/lib/server/db/neon";
import { CHAT_POLICY, enforceLimits } from "@/lib/server/limits/policies";

/**
 * Shared Gemini plumbing for the general assistant (app/api/chat) and the
 * case assistant (app/api/cases/[id]/assist).
 *
 * D7: neither the prompt nor the reply is stored or logged anywhere. The model
 * is called without tools, so a reply cannot write anything, including a score.
 */

export const ASSISTANT_PROVIDER = "google" as const;
export const ASSISTANT_TIMEOUT_MS = 25_000;

export type AssistantCapacity = { ok: true; release: () => void } | { ok: false; response: Response };

/**
 * Takes a shared-limit lease and a process-local slot. Call before anything
 * else is recorded or sent, so a refused request has no side effects.
 */
export async function acquireAssistantCapacity(principal: RequestPrincipal): Promise<AssistantCapacity> {
  // Shared limits across all instances (per user, per workspace, concurrency).
  // Skipped only in the dev-server test bypass, which has no session or database.
  let releaseShared: () => Promise<void> = async () => undefined;
  if (principal.access) {
    const limits = await enforceLimits(getDatabase(), CHAT_POLICY, principal);
    if (!limits.ok) return { ok: false, response: limits.response };
    releaseShared = limits.release;
  }

  // Process-local gate kept as an extra safeguard for this instance only.
  const releaseLocal = acquireChatSlot();
  if (!releaseLocal) {
    void releaseShared();
    return {
      ok: false,
      response: Response.json({ error: "Chat service is busy. Retry shortly." }, { status: 429, headers: { "Retry-After": "5" } }),
    };
  }
  return {
    ok: true,
    release: () => {
      releaseLocal();
      void releaseShared().catch(() => undefined);
    },
  };
}

/** Streams one Gemini reply. `release` is called exactly once, when the response ends or fails. */
export async function streamAssistantReply(
  request: Request,
  release: () => void,
  input: { messages: UIMessage[]; system: string },
): Promise<Response> {
  const abortController = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, ASSISTANT_TIMEOUT_MS);
  const abortFromRequest = () => abortController.abort(request.signal.reason);
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abortFromRequest);
    release();
  };
  request.signal.addEventListener("abort", abortFromRequest, { once: true });
  if (request.signal.aborted) {
    cleanup();
    abortFromRequest();
    return Response.json({ error: "Chat request was cancelled." }, { status: 499 });
  }

  try {
    const modelMessages = await convertToModelMessages(input.messages);
    const startAttempt = (): ReadableStream<UIMessageChunk> => {
      try {
        const result = streamText({
          model: google(GEMINI_MODEL_ID),
          system: input.system,
          messages: modelMessages,
          abortSignal: abortController.signal,
          // A request with no content after this long is treated as stalled and restarted once.
          timeout: { firstChunkMs: GEMINI_MODEL_SETTINGS.firstChunkTimeoutMs },
          temperature: GEMINI_MODEL_SETTINGS.temperature,
          topP: GEMINI_MODEL_SETTINGS.topP,
          maxOutputTokens: GEMINI_MODEL_SETTINGS.maxOutputTokens,
          maxRetries: GEMINI_MODEL_SETTINGS.maxRetries,
          providerOptions: {
            google: {
              thinkingConfig: { thinkingBudget: GEMINI_MODEL_SETTINGS.thinkingBudget },
            } satisfies GoogleLanguageModelOptions,
          },
        });
        return toUIMessageStream({
          stream: result.stream,
          onError: (error) => encodeStreamError(describeProviderError(error, { timedOut })),
          // The finish reason lets the client explain safety blocks and length-truncated replies.
          messageMetadata: ({ part }): ChatMessageMetadata | undefined =>
            part.type === "finish" ? { finishReason: part.finishReason } : undefined,
        });
      } catch {
        return errorChunkStream(CHAT_ERROR_MESSAGES.generic);
      }
    };

    const userCancelled = () => request.signal.aborted;
    return createUIMessageStreamResponse({
      stream: withStallRetry({
        startAttempt,
        maxAttempts: GEMINI_MODEL_SETTINGS.stallAttempts,
        canRetry: () => !timedOut && !userCancelled(),
        // The slot and route timer are released once, when the combined stream ends.
        onDone: cleanup,
      }).pipeThrough(surfaceTimeoutAborts(userCancelled)),
      consumeSseStream: consumeStream,
    });
  } catch {
    // Provider exceptions can contain request details; do not log them verbatim.
    cleanup();
    return Response.json({ error: CHAT_ERROR_MESSAGES.generic }, { status: 500 });
  }
}

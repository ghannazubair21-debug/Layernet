import { parseChatMessages } from "@/lib/server/chatRequest";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { acquireAssistantCapacity, streamAssistantReply } from "@/lib/server/assistantRun";
import { checkRequestOrigin } from "@/lib/server/requestGuard";
import { authorizeRequest } from "@/lib/server/auth/requestAccess";
import { AI_SYSTEM_PROMPT } from "@/lib/ai-config";

export const maxDuration = 30;
const MAX_CHAT_REQUEST_BYTES = 128_000;

/** Truthful configuration probe for the Health screen. Never exposes the key itself. */
export async function GET(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return Response.json({ error: guard.error }, { status: guard.status });
  const authorized = await authorizeRequest(request, "transaction.read");
  if (!authorized.ok) return authorized.response;
  return Response.json({ configured: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY) });
}

/**
 * General investigation questions. No workspace data is attached and nothing
 * is stored (D7): only what the analyst typed is sent to Gemini.
 */
export async function POST(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return Response.json({ error: guard.error }, { status: guard.status });

  // Signed-in user with the ai.assist permission in the selected workspace.
  const authorized = await authorizeRequest(request, "ai.assist");
  if (!authorized.ok) return authorized.response;

  const parsedBody = await readBoundedJson(request, MAX_CHAT_REQUEST_BYTES);
  if (!parsedBody.ok) {
    return Response.json({ error: parsedBody.error }, { status: parsedBody.status });
  }

  const parsedMessages = parseChatMessages(parsedBody.value);
  if (!parsedMessages.ok) {
    return Response.json({ error: parsedMessages.error }, { status: 400 });
  }

  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json({ error: "Gemini API key is not configured." }, { status: 503 });
  }

  const capacity = await acquireAssistantCapacity(authorized.principal);
  if (!capacity.ok) return capacity.response;
  return streamAssistantReply(request, capacity.release, { messages: parsedMessages.messages, system: AI_SYSTEM_PROMPT });
}

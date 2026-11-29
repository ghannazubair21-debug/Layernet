import { z } from "zod";
import { CASE_ASSIST_SYSTEM_PROMPT, GEMINI_MODEL_ID } from "@/lib/ai-config";
import { formatSharedRecords, loadSharedRecords, MAX_SHARED_TRANSACTIONS } from "@/lib/server/assist/sharedContext";
import { ASSISTANT_PROVIDER, acquireAssistantCapacity, streamAssistantReply } from "@/lib/server/assistantRun";
import { AccessError, requirePermission } from "@/lib/server/auth/access";
import { authorizeRequest } from "@/lib/server/auth/requestAccess";
import { parseChatMessages } from "@/lib/server/chatRequest";
import { CaseError, getCase, recordAiAssist } from "@/lib/server/db/cases";
import { DatabaseUnavailableError } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db/neon";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { checkRequestOrigin } from "@/lib/server/requestGuard";
import { isUuid } from "@/lib/server/api/records";

export const maxDuration = 30;
const MAX_ASSIST_REQUEST_BYTES = 128_000;

const SharedIdsSchema = z.object({
  transactionIds: z.array(z.uuid()).min(1).max(MAX_SHARED_TRANSACTIONS),
});

const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Case assistant (Phase 4, D7). The analyst chooses which of the case's
 * transactions to share; the server sends Gemini only those records' own
 * fields and stored scores, never account or device references, comments or
 * other cases.
 *
 * Order matters: every check, then the shared limits, then the
 * `ai_assist_used` case event, and only then the provider call. If the event
 * cannot be recorded, nothing is sent. The prompt and reply are never stored,
 * and the model has no tools, so it cannot change a score or any record.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return json({ error: guard.error }, guard.status);

  const authorized = await authorizeRequest(request, "ai.assist");
  if (!authorized.ok) return authorized.response;
  const access = authorized.principal.access;
  if (!access) return json({ error: "Case assistance needs a signed-in session." }, 503);
  try {
    requirePermission(access, "case.read");
  } catch (error) {
    if (error instanceof AccessError) return json({ error: error.message }, error.status);
    throw error;
  }

  const { id } = await params;
  if (!isUuid(id)) return json({ error: "Case not found." }, 404);

  const body = await readBoundedJson(request, MAX_ASSIST_REQUEST_BYTES);
  if (!body.ok) return json({ error: body.error }, body.status);
  const shared = SharedIdsSchema.safeParse(body.value && typeof body.value === "object" ? { transactionIds: (body.value as Record<string, unknown>).transactionIds } : {});
  if (!shared.success) return json({ error: `Choose between 1 and ${MAX_SHARED_TRANSACTIONS} of the case's transactions to share.` }, 400);
  const messages = parseChatMessages(body.value);
  if (!messages.ok) return json({ error: messages.error }, 400);

  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) return json({ error: "Gemini API key is not configured." }, 503);

  const db = getDatabase();
  const actor = { workspaceId: access.workspace.id, actorUserId: access.user.id };
  let system: string;
  try {
    const detail = await getCase(db, actor.workspaceId, id);
    if (!detail) return json({ error: "Case not found." }, 404);
    const records = await loadSharedRecords(db, actor.workspaceId, detail.case, shared.data.transactionIds);
    system = `${CASE_ASSIST_SYSTEM_PROMPT}\n\n${formatSharedRecords(records)}`;
  } catch (error) {
    return failure(error);
  }

  const capacity = await acquireAssistantCapacity(authorized.principal);
  if (!capacity.ok) return capacity.response;

  try {
    await recordAiAssist(db, actor, id, { provider: ASSISTANT_PROVIDER, modelId: GEMINI_MODEL_ID, sharedTransactionIds: shared.data.transactionIds });
  } catch (error) {
    capacity.release();
    return failure(error, "The assistant was not used: sharing could not be recorded. Nothing was sent.");
  }

  return streamAssistantReply(request, capacity.release, { messages: messages.messages, system });
}

function failure(error: unknown, unavailable = "Case assistance is unavailable. Retry shortly."): Response {
  if (error instanceof CaseError) return json({ error: error.message }, error.status);
  if (error instanceof DatabaseUnavailableError) return json({ error: unavailable }, 503);
  console.error(`[layernet:assist] request failed (${error instanceof Error ? error.name : "unknown"}).`);
  return json({ error: unavailable }, 503);
}

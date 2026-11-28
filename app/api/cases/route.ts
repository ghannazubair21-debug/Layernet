import { z } from "zod";
import { CASE_STATUSES } from "@/lib/domain/contracts";
import { listCases, openCase } from "@/lib/server/db/cases";
import {
  beginRecordsRequest,
  jsonResponse,
  readRecordBody,
  recordsErrorResponse,
} from "@/lib/server/api/records";

const OpenCaseSchema = z.object({
  title: z.string().trim().min(1).max(200),
  transactionIds: z.array(z.uuid()).min(1).max(500),
}).strict();

/** Cases in the caller's workspace, newest first; optional ?status=open|in_review|escalated|closed. */
export async function GET(request: Request) {
  const begun = await beginRecordsRequest(request, ["case.read"], { write: false });
  if (!begun.ok) return begun.response;
  const status = new URL(request.url).searchParams.get("status");
  if (status !== null && !(CASE_STATUSES as readonly string[]).includes(status)) {
    return jsonResponse({ error: `status must be one of ${CASE_STATUSES.join(", ")}.` }, 400);
  }
  try {
    const items = await listCases(begun.value.db, begun.value.access.workspace.id, {
      status: (status ?? undefined) as (typeof CASE_STATUSES)[number] | undefined,
    });
    return jsonResponse({ workspaceId: begun.value.access.workspace.id, items });
  } catch (error) {
    return recordsErrorResponse(error, "cases");
  }
}

/** Opens a case over one or more transactions of the caller's workspace. */
export async function POST(request: Request) {
  const begun = await beginRecordsRequest(request, ["case.create"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const input = OpenCaseSchema.parse(body.value);
    const detail = await openCase(db, { workspaceId: access.workspace.id, actorUserId: access.user.id }, input);
    return jsonResponse(detail, 201);
  } catch (error) {
    return recordsErrorResponse(error, "cases");
  } finally {
    await release();
  }
}

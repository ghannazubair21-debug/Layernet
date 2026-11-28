import { z } from "zod";
import type { Permission } from "@/lib/domain/contracts";
import { requirePermission, AccessError } from "@/lib/server/auth/access";
import { applyCaseChange, getCase, type CaseChange } from "@/lib/server/db/cases";
import {
  beginRecordsRequest,
  isUuid,
  jsonResponse,
  readRecordBody,
  recordsErrorResponse,
} from "@/lib/server/api/records";

const text = (max: number) => z.string().trim().min(1).max(max);

const CaseChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("comment"), body: text(4_000) }).strict(),
  z.object({ kind: z.literal("status"), to: z.enum(["open", "in_review", "escalated"]) }).strict(),
  z.object({ kind: z.literal("assign"), assigneeUserId: z.uuid().nullable() }).strict(),
  z.object({ kind: z.literal("close"), disposition: z.enum(["confirmed_fraud", "not_fraud", "inconclusive"]), rationale: text(4_000) }).strict(),
  z.object({ kind: z.literal("link"), transactionId: z.uuid() }).strict(),
  z.object({ kind: z.literal("unlink"), transactionId: z.uuid(), reason: text(500) }).strict(),
]);

/**
 * Permission per change. Closing and reopening a closed case are lead
 * decisions (case.close); assignment needs case.assign; the rest case.comment
 * or case.create (analyst and above).
 */
function permissionFor(change: CaseChange, currentStatus: string): Permission {
  switch (change.kind) {
    case "close": return "case.close";
    case "assign": return "case.assign";
    case "status": return currentStatus === "closed" ? "case.close" : "case.comment";
    case "link":
    case "unlink": return "case.create";
    case "comment": return "case.comment";
  }
}

/** Applies one change to a case and records it in the case history. Returns the updated case and history. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const begun = await beginRecordsRequest(request, ["case.comment"], { write: true });
  if (!begun.ok) return begun.response;
  const { db, access, release } = begun.value;
  try {
    const { id } = await params;
    if (!isUuid(id)) return jsonResponse({ error: "Case not found." }, 404);
    const body = await readRecordBody(request);
    if (!body.ok) return body.response;
    const change = CaseChangeSchema.parse(body.value) as CaseChange;

    const current = await getCase(db, access.workspace.id, id);
    if (!current) return jsonResponse({ error: "Case not found." }, 404);
    try {
      requirePermission(access, permissionFor(change, current.case.status));
    } catch (error) {
      if (error instanceof AccessError) return jsonResponse({ error: error.message }, error.status);
      throw error;
    }
    const detail = await applyCaseChange(db, { workspaceId: access.workspace.id, actorUserId: access.user.id }, id, change);
    return jsonResponse(detail);
  } catch (error) {
    return recordsErrorResponse(error, "cases");
  } finally {
    await release();
  }
}

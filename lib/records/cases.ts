/**
 * Browser client for the investigation-case APIs (app/api/cases, app/api/workspace).
 * The server authorizes every change; the permission list here only decides
 * which controls to show.
 */
import type { CaseEvent, InvestigationCase, Permission, Role } from "@/lib/domain/contracts";
import { requestRecordsJson } from "@/lib/records/serverRecords";

export type CaseStatus = InvestigationCase["status"];
export type CaseDisposition = NonNullable<InvestigationCase["disposition"]>;

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  open: "Open",
  in_review: "In review",
  escalated: "Escalated",
  closed: "Closed",
};

export const DISPOSITION_LABELS: Record<CaseDisposition, string> = {
  confirmed_fraud: "Confirmed fraud",
  not_fraud: "Not fraud",
  inconclusive: "Inconclusive",
};

export interface WorkspaceMember {
  userId: string;
  displayName: string;
  role: Role;
  disabled: boolean;
}

export interface WorkspaceContext {
  workspace: { id: string; name: string };
  me: { userId: string; displayName: string; role: Role; permissions: Permission[] };
  members: WorkspaceMember[];
}

export interface CaseDetail {
  case: InvestigationCase;
  events: CaseEvent[];
}

/** One change to a case, exactly as app/api/cases/[id]/events accepts it. */
export type CaseChange =
  | { kind: "comment"; body: string }
  | { kind: "status"; to: Exclude<CaseStatus, "closed"> }
  | { kind: "assign"; assigneeUserId: string | null }
  | { kind: "close"; disposition: CaseDisposition; rationale: string }
  | { kind: "link"; transactionId: string }
  | { kind: "unlink"; transactionId: string; reason: string };

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function fetchWorkspaceContext(): Promise<WorkspaceContext> {
  return requestRecordsJson<WorkspaceContext>("/api/workspace");
}

export async function fetchCases(status?: CaseStatus): Promise<InvestigationCase[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return (await requestRecordsJson<{ items: InvestigationCase[] }>(`/api/cases${query}`)).items;
}

export function fetchCase(caseId: string): Promise<CaseDetail> {
  return requestRecordsJson<CaseDetail>(`/api/cases/${encodeURIComponent(caseId)}`);
}

export function openCase(input: { title: string; transactionIds: string[] }): Promise<CaseDetail> {
  return requestRecordsJson<CaseDetail>("/api/cases", json(input));
}

export function changeCase(caseId: string, change: CaseChange): Promise<CaseDetail> {
  return requestRecordsJson<CaseDetail>(`/api/cases/${encodeURIComponent(caseId)}/events`, json(change));
}

/**
 * Status moves offered as buttons (closing has its own form). Mirrors
 * canTransitionCase in lib/domain/contracts.ts; the server re-checks.
 */
export const STATUS_MOVES: Record<CaseStatus, Exclude<CaseStatus, "closed">[]> = {
  open: ["in_review", "escalated"],
  in_review: ["open", "escalated"],
  escalated: ["in_review"],
  closed: ["in_review"],
};

export function memberName(members: readonly WorkspaceMember[], userId: string | null, meId?: string): string {
  if (userId === null) return "Unassigned";
  if (userId === meId) return "You";
  return members.find((member) => member.userId === userId)?.displayName ?? "Former member";
}

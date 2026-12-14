/**
 * Browser client for workspace members and invitations (B4). It only calls the
 * B3 routes (app/api/workspace/members, app/api/workspace/invitations,
 * app/api/invitations/accept). Every rule — admin only, last admin, single-use
 * tokens, expiry, the open-invitation cap — is enforced on the server; the
 * helpers here only decide what to show and how to word it.
 */
import type { Role, WorkspaceInvitation } from "@/lib/domain/contracts";
import { requestRecordsJson } from "@/lib/records/serverRecords";

/** Mirrors INVITATION_MIN_DAYS / DEFAULT / MAX in lib/server/db/members.ts (checked by a test). */
export const INVITATION_DAY_LIMITS = { min: 1, default: 7, max: 14 } as const;

export const ROLE_LABELS: Record<Role, string> = { viewer: "Viewer", analyst: "Analyst", lead: "Lead", admin: "Admin" };
export const ROLE_ORDER: readonly Role[] = ["viewer", "analyst", "lead", "admin"];

export const INVITATION_STATUS_LABELS: Record<WorkspaceInvitation["status"], string> = {
  open: "Open",
  used: "Accepted",
  revoked: "Revoked",
  expired: "Expired",
};

export interface MemberDetail {
  userId: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  grantedAt: string;
}

export interface CreatedInvitation {
  invitation: WorkspaceInvitation;
  /** `/invite#<token>`: shown once, never stored or retrievable again. */
  invitePath: string;
}

export interface RoleChangeResult {
  userId: string;
  role: Role;
  previousRole: Role;
  changed: boolean;
}

export interface RemovalResult {
  userId: string;
  previousRole: Role;
  via: "removed" | "left";
}

export interface AcceptResult {
  workspaceId: string;
  role: Role;
  alreadyMember: boolean;
}

const send = (method: "POST" | "PATCH", body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function fetchMembers(): Promise<MemberDetail[]> {
  return (await requestRecordsJson<{ members: MemberDetail[] }>("/api/workspace/members")).members;
}

export async function fetchInvitations(): Promise<WorkspaceInvitation[]> {
  return (await requestRecordsJson<{ invitations: WorkspaceInvitation[] }>("/api/workspace/invitations")).invitations;
}

export function createInvitation(role: Role, expiresInDays: number): Promise<CreatedInvitation> {
  return requestRecordsJson<CreatedInvitation>("/api/workspace/invitations", send("POST", { role, expiresInDays }));
}

export async function revokeInvitation(invitationId: string): Promise<WorkspaceInvitation> {
  const path = `/api/workspace/invitations/${encodeURIComponent(invitationId)}`;
  return (await requestRecordsJson<{ invitation: WorkspaceInvitation }>(path, { method: "DELETE" })).invitation;
}

export function changeMemberRole(userId: string, role: Role): Promise<RoleChangeResult> {
  return requestRecordsJson<RoleChangeResult>(`/api/workspace/members/${encodeURIComponent(userId)}`, send("PATCH", { role }));
}

/** Removes a member (admin), or leaves the workspace when `userId` is the caller's own id. */
export function removeMember(userId: string): Promise<RemovalResult> {
  return requestRecordsJson<RemovalResult>(`/api/workspace/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

/** The server ignores the selected-workspace header for this call; any invalid token gets one generic message. */
export function acceptInvitation(token: string): Promise<AcceptResult> {
  return requestRecordsJson<AcceptResult>("/api/invitations/accept", send("POST", { token }));
}

/** The full link an admin copies. The token stays in the fragment, so it never reaches a server log. */
export function inviteLink(origin: string, invitePath: string): string {
  return new URL(invitePath, origin).toString();
}

/** UI hint mirroring the server's last-admin rule: true when this change would leave the workspace without an admin. */
export function wouldRemoveLastAdmin(members: readonly MemberDetail[], userId: string, nextRole: Role | null): boolean {
  const target = members.find((member) => member.userId === userId);
  if (!target || target.role !== "admin" || nextRole === "admin") return false;
  return members.filter((member) => member.role === "admin").length <= 1;
}

/** Invitations worth acting on first: open ones, newest first; ended ones after them. */
export function sortInvitations(invitations: readonly WorkspaceInvitation[]): WorkspaceInvitation[] {
  return [...invitations].sort((a, b) => {
    if ((a.status === "open") !== (b.status === "open")) return a.status === "open" ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Reads and validates the token from `#<token>`; anything else is treated as no token. */
export function tokenFromHash(hash: string): string | null {
  const token = hash.startsWith("#") ? hash.slice(1) : hash;
  return /^[A-Za-z0-9_-]{16,128}$/.test(token) ? token : null;
}

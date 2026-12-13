/**
 * Workspace invitations and member management (migration 0006; Milestone B,
 * DR-01; docs/MILESTONE_B_PLAN_v1.md §3).
 *
 * Rules enforced here, inside one database transaction each:
 *   * An invitation token is 256 random bits, returned once by
 *     createInvitation and never stored, logged or audited; only its SHA-256
 *     is kept.
 *   * Accepting is single use: one UPDATE … WHERE used_at IS NULL AND
 *     revoked_at IS NULL AND expires_at > now … RETURNING claims the row, so
 *     two concurrent accepts cannot both succeed. A user who is already a
 *     member keeps their role and does not use up the invitation.
 *   * Role changes, removal and leaving lock the workspace's memberships
 *     (SELECT … FOR UPDATE) and refuse any change that would leave the
 *     workspace without an admin. The acting admin is checked on the locked
 *     rows, so an admin demoted a moment earlier cannot act.
 *   * At most OPEN_INVITATION_CAP open invitations per workspace.
 *   * Audit event details never contain a token, its hash or free text.
 *
 * Route-level permission checks (workspace.manage-members) remain the
 * caller's job, as everywhere in lib/server/db.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { RoleSchema, WorkspaceInvitationSchema, type Role, type WorkspaceInvitation } from "@/lib/domain/contracts";
import type { Database, Row } from "./database";
import { appendAuditEvent } from "./repository";

export const INVITATION_DEFAULT_DAYS = 7;
export const INVITATION_MIN_DAYS = 1;
export const INVITATION_MAX_DAYS = 14;
export const OPEN_INVITATION_CAP = 20;
/** Ended invitation rows are deleted this many days after they were used, revoked or expired. */
export const INVITATION_PRUNE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A member or invitation operation that cannot be applied; `status` is the HTTP status to report. */
export class MemberError extends Error {
  constructor(
    readonly status: 403 | 404 | 409 | 422,
    message: string,
  ) {
    super(message);
    this.name = "MemberError";
  }
}

/** One message for every unusable token, so a response does not reveal which tokens exist. */
export const INVALID_INVITATION_MESSAGE =
  "This invitation link is not valid. It may have expired, been used or been revoked.";

const iso = (value: unknown): string => (value instanceof Date ? value : new Date(String(value))).toISOString();
const isoOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : iso(value));

/** SHA-256 (hex) of an invitation token; the only form in which a token is stored. */
export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A token that is not 43 URL-safe base64 characters cannot be one we issued. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function toInvitation(row: Row, now: Date): WorkspaceInvitation {
  const usedAt = isoOrNull(row.used_at);
  const revokedAt = isoOrNull(row.revoked_at);
  const expiresAt = iso(row.expires_at);
  const status = usedAt ? "used" : revokedAt ? "revoked" : new Date(expiresAt) <= now ? "expired" : "open";
  return WorkspaceInvitationSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    role: row.role,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    expiresAt,
    usedBy: row.used_by ?? null,
    usedAt,
    revokedBy: row.revoked_by ?? null,
    revokedAt,
    status,
  });
}

interface LockedMember {
  userId: string;
  role: Role;
}

/** Locks every membership row of the workspace for the rest of the transaction. */
async function lockMembers(tx: Database, workspaceId: string): Promise<LockedMember[]> {
  const { rows } = await tx.query(
    "SELECT user_id, role FROM memberships WHERE workspace_id = $1 ORDER BY user_id FOR UPDATE",
    [workspaceId],
  );
  return rows.map((row) => ({ userId: String(row.user_id), role: RoleSchema.parse(row.role) }));
}

function requireAdmin(members: LockedMember[], actorUserId: string): void {
  if (!members.some((m) => m.userId === actorUserId && m.role === "admin")) {
    throw new MemberError(403, "Only a workspace admin can manage members.");
  }
}

const adminCount = (members: LockedMember[]) => members.filter((m) => m.role === "admin").length;

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export interface CreatedInvitation {
  invitation: WorkspaceInvitation;
  /** Shown once to the admin who created it; never stored or logged. */
  token: string;
}

export async function createInvitation(
  db: Database,
  input: { workspaceId: string; role: Role; createdBy: string; expiresInDays?: number; now?: Date },
): Promise<CreatedInvitation> {
  const role = RoleSchema.parse(input.role);
  const days = input.expiresInDays ?? INVITATION_DEFAULT_DAYS;
  if (!Number.isInteger(days) || days < INVITATION_MIN_DAYS || days > INVITATION_MAX_DAYS) {
    throw new MemberError(422, `An invitation must expire after ${INVITATION_MIN_DAYS} to ${INVITATION_MAX_DAYS} days.`);
  }
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + days * DAY_MS);
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();

  return db.transaction(async (tx) => {
    // Locking the members serialises invitation creation per workspace, so the cap holds under concurrency.
    requireAdmin(await lockMembers(tx, input.workspaceId), input.createdBy);
    const open = await tx.query(
      `SELECT count(*)::int AS n FROM workspace_invitations
       WHERE workspace_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`,
      [input.workspaceId, now.toISOString()],
    );
    if (Number(open.rows[0].n) >= OPEN_INVITATION_CAP) {
      throw new MemberError(409, `A workspace can have at most ${OPEN_INVITATION_CAP} open invitations. Revoke one first.`);
    }
    const { rows } = await tx.query(
      `INSERT INTO workspace_invitations (id, workspace_id, role, token_sha256, created_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [id, input.workspaceId, role, hashInvitationToken(token), input.createdBy, now.toISOString(), expiresAt.toISOString()],
    );
    await appendAuditEvent(tx, {
      workspaceId: input.workspaceId,
      actorUserId: input.createdBy,
      action: "member.invited",
      targetType: "invitation",
      targetId: id,
      details: { role, invitationId: id, expiresAt: expiresAt.toISOString() },
    });
    return { invitation: toInvitation(rows[0], now), token };
  });
}

/** A workspace's invitations, newest first, without tokens or hashes. Ended rows remain until pruned. */
export async function listInvitations(db: Database, workspaceId: string, now = new Date()): Promise<WorkspaceInvitation[]> {
  const { rows } = await db.query(
    `SELECT id, workspace_id, role, created_by, created_at, expires_at, used_by, used_at, revoked_by, revoked_at
     FROM workspace_invitations WHERE workspace_id = $1
     ORDER BY created_at DESC, id`,
    [workspaceId],
  );
  return rows.map((row) => toInvitation(row, now));
}

export async function revokeInvitation(
  db: Database,
  input: { workspaceId: string; invitationId: string; revokedBy: string; now?: Date },
): Promise<WorkspaceInvitation> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    requireAdmin(await lockMembers(tx, input.workspaceId), input.revokedBy);
    const { rows } = await tx.query(
      `UPDATE workspace_invitations SET revoked_by = $3, revoked_at = $4
       WHERE workspace_id = $1 AND id = $2 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $4
       RETURNING *`,
      [input.workspaceId, input.invitationId, input.revokedBy, now.toISOString()],
    );
    if (rows.length === 0) {
      const existing = await tx.query("SELECT 1 FROM workspace_invitations WHERE workspace_id = $1 AND id = $2", [
        input.workspaceId,
        input.invitationId,
      ]);
      if (existing.rows.length === 0) throw new MemberError(404, "Invitation not found.");
      throw new MemberError(409, "This invitation has already been used, revoked or expired.");
    }
    await appendAuditEvent(tx, {
      workspaceId: input.workspaceId,
      actorUserId: input.revokedBy,
      action: "member.invitation-revoked",
      targetType: "invitation",
      targetId: input.invitationId,
      details: { invitationId: input.invitationId },
    });
    return toInvitation(rows[0], now);
  });
}

export interface AcceptedInvitation {
  workspaceId: string;
  role: Role;
  /** True when the user was already a member: their role was not changed and the invitation was not used up. */
  alreadyMember: boolean;
}

/** Thrown inside the transaction to roll back a claim that lost a race with another membership grant. */
class AlreadyMemberRollback extends Error {}

export async function acceptInvitation(
  db: Database,
  input: { token: string; userId: string; now?: Date },
): Promise<AcceptedInvitation> {
  if (!TOKEN_PATTERN.test(input.token)) throw new MemberError(404, INVALID_INVITATION_MESSAGE);
  const now = input.now ?? new Date();
  const hash = hashInvitationToken(input.token);

  const attempt = () =>
    db.transaction(async (tx): Promise<AcceptedInvitation> => {
      const user = await tx.query("SELECT disabled_at FROM users WHERE id = $1", [input.userId]);
      if (user.rows.length === 0 || user.rows[0].disabled_at != null) {
        throw new MemberError(403, "This account cannot accept invitations.");
      }
      const found = await tx.query(
        `SELECT id, workspace_id, role, created_by FROM workspace_invitations
         WHERE token_sha256 = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $2`,
        [hash, now.toISOString()],
      );
      if (found.rows.length === 0) throw new MemberError(404, INVALID_INVITATION_MESSAGE);
      const invitation = found.rows[0];
      const workspaceId = String(invitation.workspace_id);

      const existing = await tx.query("SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2", [
        workspaceId,
        input.userId,
      ]);
      if (existing.rows.length > 0) {
        return { workspaceId, role: RoleSchema.parse(existing.rows[0].role), alreadyMember: true };
      }

      // Claim the invitation atomically; a concurrent accept of the same token finds no row.
      const claimed = await tx.query(
        `UPDATE workspace_invitations SET used_by = $2, used_at = $3
         WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > $3
         RETURNING id`,
        [invitation.id, input.userId, now.toISOString()],
      );
      if (claimed.rows.length === 0) throw new MemberError(404, INVALID_INVITATION_MESSAGE);

      const role = RoleSchema.parse(invitation.role);
      const granted = await tx.query(
        `INSERT INTO memberships (workspace_id, user_id, role, granted_at, granted_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, user_id) DO NOTHING
         RETURNING role`,
        [workspaceId, input.userId, role, now.toISOString(), invitation.created_by],
      );
      // Became a member through another path in the meantime: undo the claim and report the existing role.
      if (granted.rows.length === 0) throw new AlreadyMemberRollback();

      await appendAuditEvent(tx, {
        workspaceId,
        actorUserId: input.userId,
        action: "member.granted",
        targetType: "user",
        targetId: input.userId,
        details: { role, via: "invitation", invitationId: String(invitation.id) },
      });
      return { workspaceId, role, alreadyMember: false };
    });

  try {
    return await attempt();
  } catch (error) {
    if (error instanceof AlreadyMemberRollback) return attempt();
    throw error;
  }
}

/** Deletes invitation rows that ended (used, revoked or expired) more than INVITATION_PRUNE_DAYS ago. */
export async function pruneEndedInvitations(db: Database, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - INVITATION_PRUNE_DAYS * DAY_MS).toISOString();
  const { rows } = await db.query(
    `DELETE FROM workspace_invitations
     WHERE COALESCE(used_at, revoked_at, expires_at) < $1
     RETURNING id`,
    [cutoff],
  );
  return rows.length;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export async function changeMemberRole(
  db: Database,
  input: { workspaceId: string; userId: string; role: Role; actorUserId: string; now?: Date },
): Promise<{ role: Role; previousRole: Role; changed: boolean }> {
  const role = RoleSchema.parse(input.role);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const members = await lockMembers(tx, input.workspaceId);
    requireAdmin(members, input.actorUserId);
    const target = members.find((m) => m.userId === input.userId);
    if (!target) throw new MemberError(404, "Member not found.");
    if (target.role === role) return { role, previousRole: role, changed: false };
    if (target.role === "admin" && adminCount(members) === 1) {
      throw new MemberError(409, "A workspace must keep at least one admin.");
    }
    await tx.query(
      "UPDATE memberships SET role = $3, granted_at = $4, granted_by = $5 WHERE workspace_id = $1 AND user_id = $2",
      [input.workspaceId, input.userId, role, now.toISOString(), input.actorUserId],
    );
    await appendAuditEvent(tx, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: "member.granted",
      targetType: "user",
      targetId: input.userId,
      details: { role, previousRole: target.role, via: "role-change" },
    });
    return { role, previousRole: target.role, changed: true };
  });
}

/**
 * Removes a member (an admin acting on someone else) or lets a member leave
 * (actor and member are the same user). Past case events, assignments and
 * audit rows stay and refer to a former member.
 */
export async function removeMember(
  db: Database,
  input: { workspaceId: string; userId: string; actorUserId: string },
): Promise<{ previousRole: Role; via: "removed" | "left" }> {
  const leaving = input.userId === input.actorUserId;
  return db.transaction(async (tx) => {
    const members = await lockMembers(tx, input.workspaceId);
    if (!leaving) requireAdmin(members, input.actorUserId);
    const target = members.find((m) => m.userId === input.userId);
    if (!target) throw new MemberError(404, "Member not found.");
    if (target.role === "admin" && adminCount(members) === 1) {
      throw new MemberError(409, "A workspace must keep at least one admin.");
    }
    await tx.query("DELETE FROM memberships WHERE workspace_id = $1 AND user_id = $2", [input.workspaceId, input.userId]);
    const via = leaving ? "left" : "removed";
    await appendAuditEvent(tx, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: "member.revoked",
      targetType: "user",
      targetId: input.userId,
      details: { previousRole: target.role, via },
    });
    return { previousRole: target.role, via };
  });
}

// ---------------------------------------------------------------------------
// Request bodies (routes, B3)
// ---------------------------------------------------------------------------

export const CreateInvitationRequestSchema = z
  .object({
    role: RoleSchema,
    expiresInDays: z.number().int().min(INVITATION_MIN_DAYS).max(INVITATION_MAX_DAYS).optional(),
  })
  .strict();

export const ChangeMemberRoleRequestSchema = z.object({ role: RoleSchema }).strict();

/** The token travels in the body only (never a URL or header), and is never echoed back. */
export const AcceptInvitationRequestSchema = z.object({ token: z.string().max(128) }).strict();

export interface MemberDetail {
  userId: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  grantedAt: string;
}

/** Members with their role and when it was granted, for the admin members page. */
export async function listMemberDetails(db: Database, workspaceId: string): Promise<MemberDetail[]> {
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.disabled_at, m.role, m.granted_at
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.workspace_id = $1
     ORDER BY lower(u.display_name), u.id`,
    [workspaceId],
  );
  return rows.map((row) => ({
    userId: String(row.id),
    displayName: String(row.display_name),
    role: RoleSchema.parse(row.role),
    disabled: row.disabled_at !== null && row.disabled_at !== undefined,
    grantedAt: new Date(row.granted_at as string).toISOString(),
  }));
}

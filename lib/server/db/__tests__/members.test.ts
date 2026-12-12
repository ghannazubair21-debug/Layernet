// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Role, User } from "@/lib/domain/contracts";
import type { Database } from "../database";
import {
  INVALID_INVITATION_MESSAGE,
  MemberError,
  OPEN_INVITATION_CAP,
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  hashInvitationToken,
  listInvitations,
  pruneEndedInvitations,
  removeMember,
  revokeInvitation,
} from "../members";
import { createWorkspace, getMembership, grantMembership, upsertUserByIdentity } from "../repository";
import { createMigratedTestDatabase } from "./testDatabase";

let db: Database;
let pg: PGlite;
let counter = 0;

beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
});
afterAll(async () => {
  await pg.close();
});

const T0 = new Date("2026-12-13T10:00:00.000Z");
const days = (n: number) => new Date(T0.getTime() + n * 24 * 60 * 60 * 1000);

async function newUser(name = "User"): Promise<User> {
  counter += 1;
  return upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: `s-${counter}`, displayName: `${name} ${counter}` });
}

let admin: User;
let workspaceId: string;

async function addMember(role: Role, name = "Member"): Promise<User> {
  const user = await newUser(name);
  await grantMembership(db, { workspaceId, userId: user.id, role, grantedBy: admin.id });
  return user;
}

async function expectMemberError(promise: Promise<unknown>, status: number, message?: RegExp | string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MemberError);
  expect((error as MemberError).status).toBe(status);
  if (message) expect((error as MemberError).message).toMatch(message);
}

async function auditRows(action: string) {
  const { rows } = await db.query(
    "SELECT actor_user_id, target_id, details FROM audit_events WHERE workspace_id = $1 AND action = $2 ORDER BY occurred_at, id",
    [workspaceId, action],
  );
  return rows.map((r) => ({ ...r, details: typeof r.details === "string" ? JSON.parse(r.details) : r.details }));
}

beforeEach(async () => {
  admin = await newUser("Admin");
  workspaceId = (await createWorkspace(db, { name: `Workspace ${counter}` })).id;
  await grantMembership(db, { workspaceId, userId: admin.id, role: "admin", grantedBy: admin.id });
});

describe("createInvitation", () => {
  it("returns a 256-bit token once and stores only its SHA-256", async () => {
    const { invitation, token } = await createInvitation(db, { workspaceId, role: "analyst", createdBy: admin.id, now: T0 });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(invitation).toMatchObject({ role: "analyst", status: "open", expiresAt: days(7).toISOString() });
    expect(invitation).not.toHaveProperty("token");

    const { rows } = await db.query("SELECT * FROM workspace_invitations WHERE id = $1", [invitation.id]);
    expect(rows[0].token_sha256).toBe(hashInvitationToken(token));
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });

  it("records member.invited without the token or its hash", async () => {
    const { invitation, token } = await createInvitation(db, { workspaceId, role: "lead", createdBy: admin.id, expiresInDays: 3, now: T0 });
    const [event] = await auditRows("member.invited");
    expect(event.details).toEqual({ role: "lead", invitationId: invitation.id, expiresAt: days(3).toISOString() });
    const all = JSON.stringify(await db.query("SELECT * FROM audit_events WHERE workspace_id = $1", [workspaceId]));
    expect(all).not.toContain(token);
    expect(all).not.toContain(hashInvitationToken(token));
  });

  it.each([0, 15, 2.5])("refuses an expiry of %s days", async (expiresInDays) => {
    await expectMemberError(createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, expiresInDays }), 422);
  });

  it("allows only admins of the workspace", async () => {
    const lead = await addMember("lead");
    await expectMemberError(createInvitation(db, { workspaceId, role: "viewer", createdBy: lead.id }), 403);
    const outsider = await newUser();
    await expectMemberError(createInvitation(db, { workspaceId, role: "viewer", createdBy: outsider.id }), 403);
  });

  it(`caps open invitations at ${OPEN_INVITATION_CAP} per workspace, counting only open ones`, async () => {
    const created = [];
    for (let i = 0; i < OPEN_INVITATION_CAP; i += 1) {
      created.push(await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 }));
    }
    await expectMemberError(createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 }), 409);
    await revokeInvitation(db, { workspaceId, invitationId: created[0].invitation.id, revokedBy: admin.id, now: T0 });
    await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    // Once the first batch has expired they no longer count.
    await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: days(8) });
  });
});

describe("acceptInvitation", () => {
  it("grants the invited role, marks the invitation used and audits it", async () => {
    const { invitation, token } = await createInvitation(db, { workspaceId, role: "analyst", createdBy: admin.id, now: T0 });
    const user = await newUser();
    const result = await acceptInvitation(db, { token, userId: user.id, now: days(1) });
    expect(result).toEqual({ workspaceId, role: "analyst", alreadyMember: false });
    expect(await getMembership(db, workspaceId, user.id)).toMatchObject({ role: "analyst", grantedBy: admin.id });
    const [listed] = await listInvitations(db, workspaceId, days(1));
    expect(listed).toMatchObject({ id: invitation.id, status: "used", usedBy: user.id });
    const granted = await auditRows("member.granted");
    expect(granted.at(-1)).toMatchObject({
      actor_user_id: user.id,
      target_id: user.id,
      details: { role: "analyst", via: "invitation", invitationId: invitation.id },
    });
  });

  it("is single use, also when two accepts race", async () => {
    const { token } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    const [a, b] = [await newUser(), await newUser()];
    const results = await Promise.allSettled([
      acceptInvitation(db, { token, userId: a.id, now: T0 }),
      acceptInvitation(db, { token, userId: b.id, now: T0 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(MemberError);
    expect(rejected.reason.status).toBe(404);
    const third = await newUser();
    await expectMemberError(acceptInvitation(db, { token, userId: third.id, now: T0 }), 404, INVALID_INVITATION_MESSAGE);
  });

  it("refuses expired, revoked, unknown and malformed tokens with one message", async () => {
    const user = await newUser();
    const expired = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, expiresInDays: 1, now: T0 });
    await expectMemberError(acceptInvitation(db, { token: expired.token, userId: user.id, now: days(1) }), 404, INVALID_INVITATION_MESSAGE);

    const revoked = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    await revokeInvitation(db, { workspaceId, invitationId: revoked.invitation.id, revokedBy: admin.id, now: T0 });
    await expectMemberError(acceptInvitation(db, { token: revoked.token, userId: user.id, now: T0 }), 404, INVALID_INVITATION_MESSAGE);

    await expectMemberError(acceptInvitation(db, { token: "A".repeat(43), userId: user.id }), 404, INVALID_INVITATION_MESSAGE);
    await expectMemberError(acceptInvitation(db, { token: "not a token", userId: user.id }), 404, INVALID_INVITATION_MESSAGE);
    expect(await getMembership(db, workspaceId, user.id)).toBeNull();
  });

  it("leaves an existing member's role alone and does not use up the invitation", async () => {
    const lead = await addMember("lead");
    const { invitation, token } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    expect(await acceptInvitation(db, { token, userId: lead.id, now: T0 })).toEqual({ workspaceId, role: "lead", alreadyMember: true });
    expect((await getMembership(db, workspaceId, lead.id))?.role).toBe("lead");
    const [listed] = (await listInvitations(db, workspaceId, T0)).filter((i) => i.id === invitation.id);
    expect(listed.status).toBe("open");
  });

  it("refuses a disabled account", async () => {
    const user = await newUser();
    await db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [user.id]);
    const { token } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    await expectMemberError(acceptInvitation(db, { token, userId: user.id, now: T0 }), 403);
  });
});

describe("revokeInvitation", () => {
  it("revokes an open invitation once and audits it", async () => {
    const { invitation } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    const revoked = await revokeInvitation(db, { workspaceId, invitationId: invitation.id, revokedBy: admin.id, now: T0 });
    expect(revoked).toMatchObject({ status: "revoked", revokedBy: admin.id });
    expect((await auditRows("member.invitation-revoked"))[0].details).toEqual({ invitationId: invitation.id });
    await expectMemberError(revokeInvitation(db, { workspaceId, invitationId: invitation.id, revokedBy: admin.id, now: T0 }), 409);
  });

  it("does not reach another workspace's invitation", async () => {
    const { invitation } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    const otherAdmin = await newUser();
    const other = await createWorkspace(db, { name: "Other" });
    await grantMembership(db, { workspaceId: other.id, userId: otherAdmin.id, role: "admin", grantedBy: otherAdmin.id });
    await expectMemberError(revokeInvitation(db, { workspaceId: other.id, invitationId: invitation.id, revokedBy: otherAdmin.id }), 404);
  });

  it("keeps a used or revoked invitation final in the database", async () => {
    const { invitation } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    await revokeInvitation(db, { workspaceId, invitationId: invitation.id, revokedBy: admin.id, now: T0 });
    await expect(
      db.query("UPDATE workspace_invitations SET revoked_at = NULL, revoked_by = NULL WHERE id = $1", [invitation.id]),
    ).rejects.toThrow(/cannot change/);
  });
});

describe("pruneEndedInvitations", () => {
  it("deletes rows 30 days after they ended and keeps their audit events", async () => {
    const used = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, now: T0 });
    await acceptInvitation(db, { token: used.token, userId: (await newUser()).id, now: T0 });
    const open = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id, expiresInDays: 14, now: days(20) });

    expect(await pruneEndedInvitations(db, days(29))).toBe(0);
    const pruned = await pruneEndedInvitations(db, days(31));
    expect(pruned).toBeGreaterThanOrEqual(1);
    const remaining = (await listInvitations(db, workspaceId, days(31))).map((i) => i.id);
    expect(remaining).toEqual([open.invitation.id]);
    expect(await auditRows("member.invited")).toHaveLength(2);
  });
});

describe("changeMemberRole", () => {
  it("changes a role and audits the previous one", async () => {
    const analyst = await addMember("analyst");
    expect(await changeMemberRole(db, { workspaceId, userId: analyst.id, role: "lead", actorUserId: admin.id })).toEqual({
      role: "lead",
      previousRole: "analyst",
      changed: true,
    });
    expect((await getMembership(db, workspaceId, analyst.id))?.role).toBe("lead");
    expect((await auditRows("member.granted")).at(-1)?.details).toEqual({ role: "lead", previousRole: "analyst", via: "role-change" });
  });

  it("refuses to leave the workspace without an admin", async () => {
    await expectMemberError(changeMemberRole(db, { workspaceId, userId: admin.id, role: "lead", actorUserId: admin.id }), 409);
    const second = await addMember("admin");
    await changeMemberRole(db, { workspaceId, userId: admin.id, role: "lead", actorUserId: second.id });
    expect((await getMembership(db, workspaceId, admin.id))?.role).toBe("lead");
  });

  it("refuses non-admins and unknown members", async () => {
    const lead = await addMember("lead");
    await expectMemberError(changeMemberRole(db, { workspaceId, userId: lead.id, role: "admin", actorUserId: lead.id }), 403);
    const outsider = await newUser();
    await expectMemberError(changeMemberRole(db, { workspaceId, userId: outsider.id, role: "viewer", actorUserId: admin.id }), 404);
  });

  it("checks the actor on the locked rows: a demoted admin cannot act", async () => {
    const second = await addMember("admin");
    const analyst = await addMember("analyst");
    await changeMemberRole(db, { workspaceId, userId: second.id, role: "viewer", actorUserId: admin.id });
    await expectMemberError(changeMemberRole(db, { workspaceId, userId: analyst.id, role: "lead", actorUserId: second.id }), 403);
  });

  it("keeps one admin when two admins demote each other at the same time", async () => {
    const second = await addMember("admin");
    const results = await Promise.allSettled([
      changeMemberRole(db, { workspaceId, userId: second.id, role: "lead", actorUserId: admin.id }),
      changeMemberRole(db, { workspaceId, userId: admin.id, role: "lead", actorUserId: second.id }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM memberships WHERE workspace_id = $1 AND role = 'admin'", [workspaceId]);
    expect(rows[0].n).toBe(1);
  });
});

describe("removeMember", () => {
  it("lets an admin remove a member and audits it", async () => {
    const analyst = await addMember("analyst");
    expect(await removeMember(db, { workspaceId, userId: analyst.id, actorUserId: admin.id })).toEqual({ previousRole: "analyst", via: "removed" });
    expect(await getMembership(db, workspaceId, analyst.id)).toBeNull();
    expect((await auditRows("member.revoked"))[0]).toMatchObject({
      actor_user_id: admin.id,
      target_id: analyst.id,
      details: { previousRole: "analyst", via: "removed" },
    });
  });

  it("lets any member leave, but not the last admin", async () => {
    const viewer = await addMember("viewer");
    expect(await removeMember(db, { workspaceId, userId: viewer.id, actorUserId: viewer.id })).toEqual({ previousRole: "viewer", via: "left" });
    await expectMemberError(removeMember(db, { workspaceId, userId: admin.id, actorUserId: admin.id }), 409);
  });

  it("refuses a non-admin removing someone else", async () => {
    const lead = await addMember("lead");
    const viewer = await addMember("viewer");
    await expectMemberError(removeMember(db, { workspaceId, userId: viewer.id, actorUserId: lead.id }), 403);
    expect(await getMembership(db, workspaceId, viewer.id)).not.toBeNull();
  });

  it("lets a removed user rejoin through a new invitation", async () => {
    const analyst = await addMember("analyst");
    await removeMember(db, { workspaceId, userId: analyst.id, actorUserId: admin.id });
    const { token } = await createInvitation(db, { workspaceId, role: "viewer", createdBy: admin.id });
    expect(await acceptInvitation(db, { token, userId: analyst.id })).toMatchObject({ role: "viewer", alreadyMember: false });
  });
});

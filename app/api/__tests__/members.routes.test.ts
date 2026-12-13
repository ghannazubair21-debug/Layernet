// @vitest-environment node
/**
 * Member and invitation APIs (Milestone B, B3) end to end: real route handlers,
 * real member functions, a real Postgres (PGlite) acting as the least-privilege
 * runtime role. Only the Clerk session is replaced by a test identity; the
 * workspace comes from the x-layernet-workspace header, as in production.
 */
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Permission, Role } from "@/lib/domain/contracts";
import type { Database } from "@/lib/server/db/database";

const state = vi.hoisted(() => ({ db: null as unknown as Database, subject: "" }));
const ISSUER = "https://issuer.example.test";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db/neon", () => ({ getDatabase: () => state.db }));
vi.mock("@/lib/server/auth/requestAccess", async () => {
  const { resolveAccess, requirePermission, AccessError } = await import("@/lib/server/auth/access");
  return {
    authorizeRequest: async (request: Request, permission: Permission) => {
      if (!state.subject) return { ok: false, response: Response.json({ error: "Sign in required." }, { status: 401 }) };
      try {
        const access = await resolveAccess(state.db, { issuer: ISSUER, subject: state.subject }, request.headers.get("x-layernet-workspace"), async () => ({
          displayName: state.subject,
        }));
        requirePermission(access, permission);
        return { ok: true, principal: { userKey: access.user.id, workspaceKey: access.workspace.id, role: access.role, access } };
      } catch (error) {
        if (error instanceof AccessError) return { ok: false, response: Response.json({ error: error.message }, { status: error.status }) };
        throw error;
      }
    },
  };
});

const { createMigratedTestDatabase } = await import("@/lib/server/db/__tests__/testDatabase");
const { grantMembership } = await import("@/lib/server/db/repository");
const { resolveAccess } = await import("@/lib/server/auth/access");
const { INVALID_INVITATION_MESSAGE, hashInvitationToken } = await import("@/lib/server/db/members");
const members = await import("../workspace/members/route");
const memberById = await import("../workspace/members/[userId]/route");
const invitations = await import("../workspace/invitations/route");
const invitationById = await import("../workspace/invitations/[id]/route");
const accept = await import("../invitations/accept/route");

let pg: PGlite;
let consoleSpies: MockInstance[] = [];
beforeAll(async () => {
  const created = await createMigratedTestDatabase();
  pg = created.pg;
  state.db = created.db;
  await state.db.exec("SET ROLE layernet_app");
});
afterAll(async () => {
  await pg.close();
});
beforeEach(() => {
  state.subject = "";
  consoleSpies = (["error", "warn", "log", "info"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
});

const ORIGIN = "http://localhost:3000";
interface Actor {
  subject: string;
  userId: string;
  /** Workspace the requests act in (sent as x-layernet-workspace). */
  workspaceId: string;
}

async function newUser(name = "User"): Promise<Actor> {
  const subject = `user-${randomUUID()}`;
  const access = await resolveAccess(state.db, { issuer: ISSUER, subject }, null, async () => ({ displayName: name }));
  return { subject, userId: access.user.id, workspaceId: access.workspace.id };
}

/** A new user who is a member of `admin`'s workspace with `role`, acting there. */
async function memberOf(admin: Actor, role: Role): Promise<Actor> {
  const user = await newUser(role);
  await grantMembership(state.db, { workspaceId: admin.workspaceId, userId: user.userId, role, grantedBy: admin.userId });
  return { ...user, workspaceId: admin.workspaceId };
}

function request(actor: Actor | null, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  state.subject = actor?.subject ?? "";
  const headers: Record<string, string> = { host: "localhost:3000", ...extraHeaders };
  if (actor) headers["x-layernet-workspace"] = actor.workspaceId;
  if (method !== "GET") headers.origin ??= ORIGIN;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (extraHeaders.origin === "") delete headers.origin;
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const userCtx = (userId: string) => ({ params: Promise.resolve({ userId }) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

async function invite(admin: Actor, body: Record<string, unknown> = { role: "analyst" }) {
  const response = await invitations.POST(request(admin, "POST", "/api/workspace/invitations", body));
  expect(response.status).toBe(201);
  const json = (await response.json()) as { invitation: { id: string; status: string }; invitePath: string };
  return { ...json, token: json.invitePath.replace("/invite#", ""), response };
}

const acceptAs = (actor: Actor, body: unknown, headers: Record<string, string> = {}) =>
  accept.POST(request(actor, "POST", "/api/invitations/accept", body, headers));

function consoleText() {
  return consoleSpies.flatMap((spy) => spy.mock.calls.flat().map(String)).join("\n");
}

describe("permission matrix", () => {
  it.each(["viewer", "analyst", "lead"] as const)("refuses every admin route to a %s", async (role) => {
    const admin = await newUser("Admin");
    const actor = await memberOf(admin, role);
    const other = await memberOf(admin, "viewer");
    const { invitation } = await invite(admin);

    const responses = [
      await members.GET(request(actor, "GET", "/api/workspace/members")),
      await invitations.GET(request(actor, "GET", "/api/workspace/invitations")),
      await invitations.POST(request(actor, "POST", "/api/workspace/invitations", { role: "viewer" })),
      await invitationById.DELETE(request(actor, "DELETE", `/api/workspace/invitations/${invitation.id}`), idCtx(invitation.id)),
      await memberById.PATCH(request(actor, "PATCH", `/api/workspace/members/${other.userId}`, { role: "admin" }), userCtx(other.userId)),
      await memberById.DELETE(request(actor, "DELETE", `/api/workspace/members/${other.userId}`), userCtx(other.userId)),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);

    const { rows } = await state.db.query("SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2", [admin.workspaceId, other.userId]);
    expect(rows[0].role).toBe("viewer");
  });

  it("lets an admin list, invite, revoke, change roles and remove", async () => {
    const admin = await newUser("Admin");
    const member = await memberOf(admin, "viewer");

    const list = await members.GET(request(admin, "GET", "/api/workspace/members"));
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { members: { userId: string; role: string; grantedAt: string }[] };
    expect(listed.members.map((m) => [m.userId, m.role]).sort()).toEqual([[admin.userId, "admin"], [member.userId, "viewer"]].sort());
    expect(listed.members.every((m) => !Number.isNaN(Date.parse(m.grantedAt)))).toBe(true);

    const { invitation } = await invite(admin, { role: "lead", expiresInDays: 3 });
    const revoked = await invitationById.DELETE(request(admin, "DELETE", `/api/workspace/invitations/${invitation.id}`), idCtx(invitation.id));
    expect(revoked.status).toBe(200);
    expect(((await revoked.json()) as { invitation: { status: string } }).invitation.status).toBe("revoked");

    const changed = await memberById.PATCH(request(admin, "PATCH", `/api/workspace/members/${member.userId}`, { role: "lead" }), userCtx(member.userId));
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ userId: member.userId, role: "lead", previousRole: "viewer", changed: true });

    const removed = await memberById.DELETE(request(admin, "DELETE", `/api/workspace/members/${member.userId}`), userCtx(member.userId));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ userId: member.userId, previousRole: "lead", via: "removed" });

    // The removed member's next request in that workspace finds nothing.
    const after = await members.GET(request(member, "GET", "/api/workspace/members"));
    expect(after.status).toBe(404);
  });

  it("refuses requests without a session", async () => {
    expect((await members.GET(request(null, "GET", "/api/workspace/members"))).status).toBe(401);
    expect((await accept.POST(request(null, "POST", "/api/invitations/accept", { token: "x" }))).status).toBe(401);
  });
});

describe("invitations end to end", () => {
  it("returns the link once, lets one user accept it, and never shows the token again", async () => {
    const admin = await newUser("Admin");
    const { invitation, invitePath, token, response } = await invite(admin, { role: "analyst" });
    expect(invitePath).toMatch(/^\/invite#[A-Za-z0-9_-]{43}$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(invitation.status).toBe("open");

    const joiner = await newUser("Joiner");
    const accepted = await acceptAs(joiner, { token });
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get("cache-control")).toBe("no-store");
    const acceptedText = await accepted.text();
    expect(JSON.parse(acceptedText)).toEqual({ workspaceId: admin.workspaceId, role: "analyst", alreadyMember: false });
    expect(acceptedText).not.toContain(token);

    const second = await acceptAs(await newUser("Late"), { token });
    expect(second.status).toBe(404);
    expect(await second.json()).toEqual({ error: INVALID_INVITATION_MESSAGE });

    const listed = await invitations.GET(request(admin, "GET", "/api/workspace/invitations"));
    const listedText = await listed.text();
    expect(listedText).not.toContain(token);
    expect(listedText).not.toContain(hashInvitationToken(token));
    const found = (JSON.parse(listedText) as { invitations: { id: string; status: string; usedBy: string }[] }).invitations.find((i) => i.id === invitation.id);
    expect(found).toMatchObject({ status: "used", usedBy: joiner.userId });

    const audit = await state.db.query("SELECT details::text AS d FROM audit_events WHERE workspace_id = $1", [admin.workspaceId]);
    expect(audit.rows.some((row) => String(row.d).includes(token) || String(row.d).includes(hashInvitationToken(token)))).toBe(false);
    expect(consoleText()).not.toContain(token);
  });

  it("accepts from any workspace: the workspace header is ignored", async () => {
    const admin = await newUser("Admin");
    const { token } = await invite(admin, { role: "viewer" });
    const joiner = await newUser("Joiner");
    const response = await acceptAs({ ...joiner, workspaceId: admin.workspaceId }, { token });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { workspaceId: string }).workspaceId).toBe(admin.workspaceId);
  });

  it.each([
    ["an empty body", {}],
    ["a non-string token", { token: 123 }],
    ["an unknown token", { token: "A".repeat(43) }],
    ["a malformed token", { token: "not a token" }],
    ["an extra field", { token: "A".repeat(43), role: "admin" }],
  ])("answers %s with the one invalid-link message", async (_label, body) => {
    const response = await acceptAs(await newUser(), body);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: INVALID_INVITATION_MESSAGE });
  });

  it("keeps an existing member's role and leaves the invitation open", async () => {
    const admin = await newUser("Admin");
    const lead = await memberOf(admin, "lead");
    const { invitation, token } = await invite(admin, { role: "viewer" });
    const response = await acceptAs(lead, { token });
    expect(await response.json()).toEqual({ workspaceId: admin.workspaceId, role: "lead", alreadyMember: true });
    const listed = (await (await invitations.GET(request(admin, "GET", "/api/workspace/invitations"))).json()) as { invitations: { id: string; status: string }[] };
    expect(listed.invitations.find((i) => i.id === invitation.id)?.status).toBe("open");
  });

  it("prunes invitations that ended over 30 days ago when a new one is created", async () => {
    const admin = await newUser("Admin");
    const oldId = randomUUID();
    await state.db.query(
      `INSERT INTO workspace_invitations (id, workspace_id, role, token_sha256, created_by, created_at, expires_at)
       VALUES ($1, $2, 'viewer', $3, $4, now() - interval '60 days', now() - interval '53 days')`,
      [oldId, admin.workspaceId, "d".repeat(64), admin.userId],
    );
    await invite(admin);
    const { rows } = await state.db.query("SELECT 1 FROM workspace_invitations WHERE id = $1", [oldId]);
    expect(rows).toHaveLength(0);
  });
});

describe("validation and request guards", () => {
  it.each([
    ["an unknown role", { role: "owner" }],
    ["an expiry of 15 days", { role: "viewer", expiresInDays: 15 }],
    ["a fractional expiry", { role: "viewer", expiresInDays: 2.5 }],
    ["an extra field", { role: "viewer", token: "x" }],
  ])("refuses an invitation with %s (422)", async (_label, body) => {
    const admin = await newUser("Admin");
    const response = await invitations.POST(request(admin, "POST", "/api/workspace/invitations", body));
    expect(response.status).toBe(422);
  });

  it("refuses an unknown role in a role change (422)", async () => {
    const admin = await newUser("Admin");
    const member = await memberOf(admin, "viewer");
    const response = await memberById.PATCH(request(admin, "PATCH", `/api/workspace/members/${member.userId}`, { role: "root" }), userCtx(member.userId));
    expect(response.status).toBe(422);
  });

  it("refuses cross-site writes", async () => {
    const admin = await newUser("Admin");
    const evil = { origin: "https://evil.example" };
    const member = await memberOf(admin, "viewer");
    const responses = [
      await invitations.POST(request(admin, "POST", "/api/workspace/invitations", { role: "viewer" }, evil)),
      await memberById.PATCH(request(admin, "PATCH", `/api/workspace/members/${member.userId}`, { role: "lead" }, evil), userCtx(member.userId)),
      await memberById.DELETE(request(admin, "DELETE", `/api/workspace/members/${member.userId}`, undefined, evil), userCtx(member.userId)),
      await acceptAs(member, { token: "A".repeat(43) }, evil),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
  });
});

describe("workspace isolation", () => {
  it("reports another workspace's members and invitations as not found", async () => {
    const adminA = await newUser("A");
    const memberA = await memberOf(adminA, "viewer");
    const { invitation } = await invite(adminA);
    const adminB = await newUser("B");

    const responses = [
      await invitationById.DELETE(request(adminB, "DELETE", `/api/workspace/invitations/${invitation.id}`), idCtx(invitation.id)),
      await memberById.PATCH(request(adminB, "PATCH", `/api/workspace/members/${memberA.userId}`, { role: "admin" }), userCtx(memberA.userId)),
      await memberById.DELETE(request(adminB, "DELETE", `/api/workspace/members/${memberA.userId}`), userCtx(memberA.userId)),
      await invitationById.DELETE(request(adminB, "DELETE", "/api/workspace/invitations/not-a-uuid"), idCtx("not-a-uuid")),
      await memberById.DELETE(request(adminB, "DELETE", "/api/workspace/members/not-a-uuid"), userCtx("not-a-uuid")),
      // Acting in a workspace one is not a member of is 404 too.
      await members.GET(request({ ...adminB, workspaceId: adminA.workspaceId }, "GET", "/api/workspace/members")),
    ];
    expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404]);

    const listed = (await (await invitations.GET(request(adminB, "GET", "/api/workspace/invitations"))).json()) as { invitations: unknown[] };
    expect(listed.invitations).toEqual([]);
  });
});

describe("last admin and leaving", () => {
  it("refuses to demote or remove the only admin (409)", async () => {
    const admin = await newUser("Admin");
    const demote = await memberById.PATCH(request(admin, "PATCH", `/api/workspace/members/${admin.userId}`, { role: "viewer" }), userCtx(admin.userId));
    const leave = await memberById.DELETE(request(admin, "DELETE", `/api/workspace/members/${admin.userId}`), userCtx(admin.userId));
    expect([demote.status, leave.status]).toEqual([409, 409]);
  });

  it("lets any member leave, after which the workspace is gone for them", async () => {
    const admin = await newUser("Admin");
    const viewer = await memberOf(admin, "viewer");
    const left = await memberById.DELETE(request(viewer, "DELETE", `/api/workspace/members/${viewer.userId}`), userCtx(viewer.userId));
    expect(left.status).toBe(200);
    expect(await left.json()).toEqual({ userId: viewer.userId, previousRole: "viewer", via: "left" });
    const again = await memberById.DELETE(request(viewer, "DELETE", `/api/workspace/members/${viewer.userId}`), userCtx(viewer.userId));
    expect(again.status).toBe(404);
  });
});

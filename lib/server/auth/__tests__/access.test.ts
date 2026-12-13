// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/server/db/database";
import { grantMembership, insertTransactionFact, listRecentTransactions } from "@/lib/server/db/repository";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { AccessError, ensureUser, requirePermission, resolveAccess } from "../access";

let db: Database;
let pg: PGlite;
beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
}, 30_000);
afterAll(async () => {
  await pg.close();
});

const ISSUER = "https://clerk.example.test";
const identity = () => ({ issuer: ISSUER, subject: `user_${randomUUID()}` });
const profile = (displayName: string) => async () => ({ displayName });

describe("first sign-in", () => {
  it("creates the user, a personal workspace and an admin membership", async () => {
    const id = identity();
    const access = await resolveAccess(db, id, null, profile("Ada"));
    expect(access.user.identity).toEqual(id);
    expect(access.user.displayName).toBe("Ada");
    expect(access.role).toBe("admin");
    expect(access.workspace.name).toBe("Ada's workspace");
    expect(access.memberships).toHaveLength(1);
  });

  it("is idempotent: later requests reuse the same user and workspace", async () => {
    const id = identity();
    const first = await resolveAccess(db, id, null, profile("Ben"));
    const second = await resolveAccess(db, id, null, profile("Changed"));
    expect(second.user.id).toBe(first.user.id);
    expect(second.workspace.id).toBe(first.workspace.id);
    expect(second.memberships).toHaveLength(1);
  });

  it("does not create two personal workspaces for simultaneous first requests", async () => {
    const id = identity();
    await Promise.all([ensureUser(db, id, profile("Cy")), ensureUser(db, id, profile("Cy"))]);
    const access = await resolveAccess(db, id, null);
    expect(access.memberships).toHaveLength(1);
  });

  it("never blocks sign-in on a failing profile lookup", async () => {
    const access = await resolveAccess(db, identity(), null, async () => {
      throw new Error("provider down");
    });
    expect(access.user.displayName).toBe("LayerNet user");
  });
});

describe("a user left with no workspace", () => {
  it("gets a new personal workspace instead of being locked out", async () => {
    const id = identity();
    const first = await resolveAccess(db, id, null, profile("Dee"));
    await db.query("DELETE FROM memberships WHERE user_id = $1", [first.user.id]);
    const [a, b] = await Promise.all([resolveAccess(db, id, null), resolveAccess(db, id, null)]);
    expect(a.user.id).toBe(first.user.id);
    expect(a.role).toBe("admin");
    expect(a.workspace.id).not.toBe(first.workspace.id);
    expect(a.workspace.name).toBe("Dee's workspace");
    expect(b.workspace.id).toBe(a.workspace.id);
    expect(a.memberships).toHaveLength(1);
  });

  it("still refuses a disabled account", async () => {
    const id = identity();
    const first = await resolveAccess(db, id, null);
    await db.query("DELETE FROM memberships WHERE user_id = $1", [first.user.id]);
    await db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [first.user.id]);
    await expect(resolveAccess(db, id, null)).rejects.toMatchObject({ status: 403 });
    const { rows } = await db.query("SELECT count(*)::int AS n FROM memberships WHERE user_id = $1", [first.user.id]);
    expect(rows[0].n).toBe(0);
  });
});

describe("workspace isolation", () => {
  it("reports another user's workspace as not found", async () => {
    const owner = await resolveAccess(db, identity(), null, profile("Owner"));
    const stranger = identity();
    await expect(resolveAccess(db, stranger, owner.workspace.id, profile("Stranger"))).rejects.toMatchObject({
      status: 404,
      message: "Workspace not found.",
    });
  });

  it("grants access through membership only, with the granted role", async () => {
    const owner = await resolveAccess(db, identity(), null, profile("Lead"));
    const memberId = identity();
    const member = await resolveAccess(db, memberId, null, profile("Member"));
    await grantMembership(db, { workspaceId: owner.workspace.id, userId: member.user.id, role: "viewer", grantedBy: owner.user.id });

    const shared = await resolveAccess(db, memberId, owner.workspace.id);
    expect(shared.role).toBe("viewer");
    expect(shared.memberships).toHaveLength(2);
    // The default (no workspace requested) stays the member's own, oldest membership.
    expect((await resolveAccess(db, memberId, null)).workspace.id).toBe(member.workspace.id);
  });

  it("scopes data reads to the resolved workspace", async () => {
    const a = await resolveAccess(db, identity(), null, profile("A"));
    const b = await resolveAccess(db, identity(), null, profile("B"));
    await insertTransactionFact(db, {
      id: randomUUID(), workspaceId: a.workspace.id, sourceTransactionId: "TX-1", eventTime: "2026-11-28T10:00:00.000Z",
      amount: 5, currency: "PKR", type: "transfer", accountRef: null, channel: null, location: null, deviceRef: null,
      provenance: { kind: "manual-entry", enteredBy: a.user.id }, ingestedAt: "2026-11-28T10:00:01.000Z",
    });
    expect(await listRecentTransactions(db, a.workspace.id)).toHaveLength(1);
    expect(await listRecentTransactions(db, b.workspace.id)).toHaveLength(0);
  });

  it("refuses a disabled account", async () => {
    const id = identity();
    const access = await resolveAccess(db, id, null, profile("Gone"));
    await db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [access.user.id]);
    await expect(resolveAccess(db, id, null)).rejects.toMatchObject({ status: 403 });
  });
});

describe("role permissions (server-side)", () => {
  it.each([
    ["viewer", "transaction.read", true],
    ["viewer", "ai.assist", false],
    ["viewer", "assessment.create", false],
    ["analyst", "ai.assist", true],
    ["analyst", "assessment.create", true],
    ["analyst", "data.export", false],
    ["lead", "data.export", true],
    ["lead", "data.delete", false],
    ["admin", "data.delete", true],
  ] as const)("%s → %s: %s", (role, permission, allowed) => {
    if (allowed) expect(() => requirePermission({ role }, permission)).not.toThrow();
    else expect(() => requirePermission({ role }, permission)).toThrow(AccessError);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { INVITATION_DEFAULT_DAYS, INVITATION_MAX_DAYS, INVITATION_MIN_DAYS } from "@/lib/server/db/members";
import {
  INVITATION_DAY_LIMITS,
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  inviteLink,
  removeMember,
  revokeInvitation,
  sortInvitations,
  tokenFromHash,
  wouldRemoveLastAdmin,
  type MemberDetail,
} from "../members";
import type { WorkspaceInvitation } from "@/lib/domain/contracts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const member = (userId: string, role: MemberDetail["role"]): MemberDetail => ({ userId, displayName: userId, role, disabled: false, grantedAt: "2026-12-01T00:00:00.000Z" });

const invitation = (id: string, status: WorkspaceInvitation["status"], createdAt: string): WorkspaceInvitation => ({
  id, workspaceId: "w", role: "analyst", createdBy: "u", createdAt, expiresAt: "2026-12-30T00:00:00.000Z",
  usedBy: null, usedAt: null, revokedBy: null, revokedAt: null, status,
});

describe("members client", () => {
  it("uses the same expiry limits as the server", () => {
    expect(INVITATION_DAY_LIMITS).toEqual({ min: INVITATION_MIN_DAYS, default: INVITATION_DEFAULT_DAYS, max: INVITATION_MAX_DAYS });
  });

  it("calls only the B3 routes with the expected methods and bodies", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ invitation: {}, members: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await createInvitation("lead", 3);
    await revokeInvitation("inv/1");
    await changeMemberRole("user_1", "viewer");
    await removeMember("user_1");
    await acceptInvitation("tok");
    const calls = fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(String(init.body)) : undefined]);
    expect(calls).toEqual([
      ["/api/workspace/invitations", "POST", { role: "lead", expiresInDays: 3 }],
      ["/api/workspace/invitations/inv%2F1", "DELETE", undefined],
      ["/api/workspace/members/user_1", "PATCH", { role: "viewer" }],
      ["/api/workspace/members/user_1", "DELETE", undefined],
      ["/api/invitations/accept", "POST", { token: "tok" }],
    ]);
  });

  it("surfaces the server's reason, for example the last-admin refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "A workspace must keep at least one admin." }, { status: 409 })));
    await expect(removeMember("me")).rejects.toThrow("A workspace must keep at least one admin.");
  });

  it("builds the full link with the token in the fragment", () => {
    expect(inviteLink("https://layernet.example", "/invite#abc_DEF-123")).toBe("https://layernet.example/invite#abc_DEF-123");
  });

  it("mirrors the last-admin rule as a hint", () => {
    const one = [member("a", "admin"), member("b", "analyst")];
    expect(wouldRemoveLastAdmin(one, "a", "lead")).toBe(true);
    expect(wouldRemoveLastAdmin(one, "a", null)).toBe(true);
    expect(wouldRemoveLastAdmin(one, "a", "admin")).toBe(false);
    expect(wouldRemoveLastAdmin(one, "b", null)).toBe(false);
    expect(wouldRemoveLastAdmin([...one, member("c", "admin")], "a", null)).toBe(false);
  });

  it("lists open invitations first, newest first", () => {
    const sorted = sortInvitations([
      invitation("old-open", "open", "2026-12-01T00:00:00.000Z"),
      invitation("used", "used", "2026-12-05T00:00:00.000Z"),
      invitation("new-open", "open", "2026-12-03T00:00:00.000Z"),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["new-open", "old-open", "used"]);
  });

  it("accepts only a well-formed token from the fragment", () => {
    const token = "Abc_def-0123456789xyzXYZ0123456789abcdefghi";
    expect(tokenFromHash(`#${token}`)).toBe(token);
    expect(tokenFromHash("")).toBeNull();
    expect(tokenFromHash("#short")).toBeNull();
    expect(tokenFromHash("#has space in it 0123456789")).toBeNull();
    expect(tokenFromHash(`#${"a".repeat(129)}`)).toBeNull();
  });
});

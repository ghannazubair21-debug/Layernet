import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WorkspaceMembers from "@/components/members/WorkspaceMembers";
import { expiryError } from "@/components/members/Invitations";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";
import { getSelectedWorkspaceId, setSelectedWorkspaceId } from "@/lib/records/workspaceSelection";

const ADMIN_PERMISSIONS = ["transaction.read", "workspace.manage-members"];
const WORKSPACE = "3d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

/** A small fake of the B3 routes, keeping state between calls. */
function fakeServer({ admin = true, adminCount = 1 }: { admin?: boolean; adminCount?: number } = {}) {
  const members = [
    { userId: "me", displayName: "Ayesha", role: admin ? "admin" : "analyst", disabled: false, grantedAt: "2026-12-01T09:00:00.000Z" },
    { userId: "u2", displayName: "Bilal", role: adminCount > 1 ? "admin" : "analyst", disabled: false, grantedAt: "2026-12-02T09:00:00.000Z" },
  ];
  const invitations: Array<Record<string, unknown>> = [];
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    if (url === "/api/workspace") {
      return Response.json({
        workspace: { id: WORKSPACE, name: "Team workspace" },
        me: { userId: "me", displayName: "Ayesha", role: members[0].role, permissions: admin ? ADMIN_PERMISSIONS : ["transaction.read"] },
        members: members.map(({ userId, displayName, role, disabled }) => ({ userId, displayName, role, disabled })),
      });
    }
    if (url === "/api/workspace/members" && method === "GET") return Response.json({ members });
    if (url === "/api/workspace/invitations" && method === "GET") return Response.json({ invitations });
    if (url === "/api/workspace/invitations" && method === "POST") {
      const invitation = { id: `inv-${invitations.length + 1}`, workspaceId: WORKSPACE, role: body.role, createdBy: "me", createdAt: "2026-12-13T10:00:00.000Z", expiresAt: "2026-12-20T10:00:00.000Z", usedBy: null, usedAt: null, revokedBy: null, revokedAt: null, status: "open" };
      invitations.push(invitation);
      return Response.json({ invitation, invitePath: "/invite#TOKEN_shown_once_0123456789abcdef" }, { status: 201 });
    }
    if (url.startsWith("/api/workspace/invitations/") && method === "DELETE") {
      const found = invitations.find((item) => item.id === url.split("/").pop());
      if (found) Object.assign(found, { status: "revoked", revokedAt: "2026-12-13T11:00:00.000Z", revokedBy: "me" });
      return Response.json({ invitation: found });
    }
    if (url.startsWith("/api/workspace/members/") && method === "PATCH") {
      const target = members.find((item) => item.userId === url.split("/").pop())!;
      const previousRole = target.role;
      target.role = body.role;
      return Response.json({ userId: target.userId, role: body.role, previousRole, changed: previousRole !== body.role });
    }
    if (url.startsWith("/api/workspace/members/") && method === "DELETE") {
      const userId = url.split("/").pop()!;
      const index = members.findIndex((item) => item.userId === userId);
      const [removed] = members.splice(index, 1);
      return Response.json({ userId, previousRole: removed.role, via: userId === "me" ? "left" : "removed" });
    }
    return Response.json({ error: "unexpected" }, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, members, invitations };
}

function renderPanel() {
  const afterLeave = vi.fn();
  render(
    <RecordsModeProvider mode="server">
      <WorkspaceMembers afterLeave={afterLeave} />
    </RecordsModeProvider>,
  );
  return afterLeave;
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("WorkspaceMembers (admin)", () => {
  it("lists members and the empty invitation state after loading", async () => {
    fakeServer();
    renderPanel();
    expect(screen.getByRole("status")).toHaveTextContent("Loading your workspace");
    const list = await screen.findByRole("list", { name: "Workspace members" });
    expect(within(list).getByText("Ayesha")).toBeInTheDocument();
    expect(within(list).getByText("Bilal")).toBeInTheDocument();
    expect(screen.getByText("No invitations yet.")).toBeInTheDocument();
  });

  it("creates an invitation, shows the link once and lists it as open; then revokes it", async () => {
    const server = fakeServer();
    renderPanel();
    await screen.findByRole("list", { name: "Workspace members" });
    await userEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
    const link = await screen.findByLabelText("Invitation link");
    expect(link).toHaveValue(`${window.location.origin}/invite#TOKEN_shown_once_0123456789abcdef`);
    expect(server.calls.find((call) => call.method === "POST")?.body).toEqual({ role: "analyst", expiresInDays: 7 });
    const invitationsList = await screen.findByRole("list", { name: "Invitations" });
    expect(within(invitationsList).getByText("Open")).toBeInTheDocument();
    await userEvent.click(within(invitationsList).getByRole("button", { name: "Revoke" }));
    expect(await screen.findByText("Invitation revoked. Its link no longer works.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Invitations" })).getByText("Revoked")).toBeInTheDocument();
    expect(screen.queryByLabelText("Invitation link")).not.toBeInTheDocument();
  });

  it("validates the expiry and requires confirmation before inviting an admin", async () => {
    const server = fakeServer();
    renderPanel();
    await screen.findByRole("list", { name: "Workspace members" });
    const days = screen.getByLabelText(/Valid for/);
    await userEvent.clear(days);
    await userEvent.type(days, "30");
    await userEvent.selectOptions(screen.getByLabelText("Role"), "admin");
    await userEvent.click(screen.getByRole("button", { name: "Create invitation link" }));
    expect(screen.getByText("Choose a whole number of days from 1 to 14.")).toBeInTheDocument();
    expect(days).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Confirm that this person should become an admin.")).toBeInTheDocument();
    expect(server.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("changes a role and removes a member after confirmation", async () => {
    const server = fakeServer();
    renderPanel();
    await screen.findByRole("list", { name: "Workspace members" });
    await userEvent.selectOptions(screen.getByLabelText("Role for Bilal"), "lead");
    await userEvent.click(screen.getAllByRole("button", { name: "Change role" })[1]);
    await userEvent.click(screen.getByRole("button", { name: "Yes, change role" }));
    expect(await screen.findByText("Bilal is now Lead.")).toBeInTheDocument();
    expect(server.members[1].role).toBe("lead");
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    expect(await screen.findByText("Bilal was removed from the workspace.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Workspace members" })).queryByText("Bilal")).not.toBeInTheDocument();
  });

  it("explains the last-admin rule instead of offering to leave or demote", async () => {
    fakeServer();
    renderPanel();
    await screen.findByRole("list", { name: "Workspace members" });
    expect(screen.getByText("You are the only admin. Make another member an admin before you leave.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Leave workspace" })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Role for Ayesha"), "viewer");
    expect(screen.getByText("A workspace needs at least one admin. Make someone else an admin first.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Change role" })[0]).toBeDisabled();
  });

  it("shows the server's error when loading fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url === "/api/workspace"
        ? Response.json({ workspace: { id: WORKSPACE, name: "Team" }, me: { userId: "me", displayName: "A", role: "admin", permissions: ADMIN_PERMISSIONS }, members: [] })
        : Response.json({ error: "Saved records are unavailable right now." }, { status: 503 })));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved records are unavailable right now.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("WorkspaceMembers (non-admin)", () => {
  it("does not request the admin lists and lets the member leave", async () => {
    const server = fakeServer({ admin: false });
    setSelectedWorkspaceId(WORKSPACE);
    const afterLeave = renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Leave workspace" }));
    expect(screen.getByText(/If it is your only workspace, you get a new, empty personal workspace/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yes, leave" }));
    await vi.waitFor(() => expect(afterLeave).toHaveBeenCalled());
    expect(server.calls.filter((call) => call.url === "/api/workspace/members" || call.url === "/api/workspace/invitations")).toEqual([]);
    expect(server.calls.at(-1)).toMatchObject({ url: "/api/workspace/members/me", method: "DELETE" });
    expect(getSelectedWorkspaceId()).toBeNull();
  });
});

describe("expiryError", () => {
  it("accepts 1 to 14 whole days only", () => {
    expect(expiryError("7")).toBeNull();
    expect(expiryError("1")).toBeNull();
    expect(expiryError("14")).toBeNull();
    expect(expiryError("0")).not.toBeNull();
    expect(expiryError("15")).not.toBeNull();
    expect(expiryError("2.5")).not.toBeNull();
    expect(expiryError("")).toBe("Enter how many days the link stays valid.");
  });
});

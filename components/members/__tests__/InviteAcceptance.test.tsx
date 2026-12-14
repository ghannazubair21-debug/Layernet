import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getSelectedWorkspaceId } from "@/lib/records/workspaceSelection";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: true }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => auth }));

import InviteAcceptance from "@/components/members/InviteAcceptance";

const TOKEN = "Abc_def-0123456789xyzXYZ0123456789abcdefghi";
const WORKSPACE = "4d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";

beforeEach(() => {
  auth.isLoaded = true;
  auth.isSignedIn = true;
  window.history.replaceState(null, "", `/invite#${TOKEN}`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("InviteAcceptance", () => {
  it("removes the token from the address bar and accepts only on request, then switches workspace", async () => {
    const fetchMock = vi.fn(async () => Response.json({ workspaceId: WORKSPACE, role: "analyst", alreadyMember: false }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InviteAcceptance />);
    await screen.findByRole("button", { name: "Accept invitation" });
    expect(window.location.hash).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByText(/You joined the workspace as Analyst/)).toBeInTheDocument();
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ token: TOKEN });
    expect(getSelectedWorkspaceId()).toBe(WORKSPACE);
    expect(window.sessionStorage.getItem("layernet-pending-invitation")).toBeNull();
  });

  it("picks up a new link opened while the page is already open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ workspaceId: WORKSPACE, role: "viewer", alreadyMember: false })));
    render(<InviteAcceptance />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept invitation" }));
    await screen.findByText(/You joined the workspace as Viewer/);
    const second = "Zyx_wvu-9876543210abcABC9876543210zyxwvutsr";
    window.history.replaceState(null, "", `/invite#${second}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(await screen.findByRole("button", { name: "Accept invitation" })).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(window.sessionStorage.getItem("layernet-pending-invitation")).toBe(second);
  });

  it("keeps the link through sign-in when signed out", async () => {
    auth.isSignedIn = false;
    const { unmount } = render(<InviteAcceptance />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in?redirect_url=%2Finvite");
    unmount();
    // Back from sign-in: no fragment any more, the token comes from this tab's storage.
    window.history.replaceState(null, "", "/invite");
    auth.isSignedIn = true;
    render(<InviteAcceptance />);
    expect(await screen.findByRole("button", { name: "Accept invitation" })).toBeInTheDocument();
  });

  it("shows the server's generic message for an unusable link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "This invitation link is invalid, expired or already used." }, { status: 404 })));
    render(<InviteAcceptance />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept invitation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This invitation link is invalid, expired or already used.");
    expect(window.sessionStorage.getItem("layernet-pending-invitation")).toBeNull();
  });

  it("says when the link is missing", async () => {
    window.history.replaceState(null, "", "/invite");
    render(<InviteAcceptance />);
    expect(await screen.findByText(/needs the full invitation link/)).toBeInTheDocument();
  });
});

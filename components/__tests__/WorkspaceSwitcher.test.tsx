import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WorkspaceSwitcher from "@/components/WorkspaceSwitcher";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";
import { dropUnavailableWorkspace, getSelectedWorkspaceId, readWorkspaceNotice, setSelectedWorkspaceId } from "@/lib/records/workspaceSelection";

const OWN = "1d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";
const SHARED = "2d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";
const GONE = "9d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";

const both = {
  defaultWorkspaceId: OWN,
  workspaces: [
    { id: OWN, name: "My workspace", role: "admin" },
    { id: SHARED, name: "Team workspace", role: "viewer" },
  ],
};

function serve(body: unknown) {
  const fetchMock = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderSwitcher(mode: "server" | "local" = "server") {
  const reload = vi.fn();
  render(
    <RecordsModeProvider mode={mode}>
      <WorkspaceSwitcher reload={reload} />
    </RecordsModeProvider>,
  );
  return reload;
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("WorkspaceSwitcher", () => {
  it("shows nothing when the user has one workspace", async () => {
    const fetchMock = serve({ defaultWorkspaceId: OWN, workspaces: [both.workspaces[0]] });
    renderSwitcher();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/workspaces", expect.anything()));
    expect(screen.queryByLabelText("Workspace")).not.toBeInTheDocument();
  });

  it("asks nothing of the server in local mode", () => {
    const fetchMock = serve(both);
    renderSwitcher("local");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists every workspace with the user's role, labelled and starting on the current one", async () => {
    serve(both);
    renderSwitcher();
    const select = await screen.findByLabelText("Workspace");
    expect(select).toHaveValue(OWN);
    expect(screen.getByRole("option", { name: "My workspace (Admin)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Team workspace (Viewer)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch" })).toBeDisabled();
  });

  it("switches only on an explicit Switch, then reloads so no old data stays on screen", async () => {
    serve(both);
    const reload = renderSwitcher();
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Workspace"), SHARED);
    expect(reload).not.toHaveBeenCalled();
    expect(getSelectedWorkspaceId()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Switch" }));
    expect(getSelectedWorkspaceId()).toBe(SHARED);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("going back to the default workspace clears the selection", async () => {
    setSelectedWorkspaceId(SHARED);
    serve(both);
    const reload = renderSwitcher();
    const user = userEvent.setup();
    const select = await screen.findByLabelText("Workspace");
    expect(select).toHaveValue(SHARED);
    await user.selectOptions(select, OWN);
    await user.click(screen.getByRole("button", { name: "Switch" }));
    expect(getSelectedWorkspaceId()).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("falls back to the default when the selected workspace is no longer the user's", async () => {
    setSelectedWorkspaceId(GONE);
    serve(both);
    const reload = renderSwitcher();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(getSelectedWorkspaceId()).toBeNull();
    expect(readWorkspaceNotice()).toMatch(/no longer available/);
  });

  it("shows the fallback notice once, after the reload", async () => {
    setSelectedWorkspaceId(GONE);
    dropUnavailableWorkspace();
    serve({ defaultWorkspaceId: OWN, workspaces: [both.workspaces[0]] });
    renderSwitcher();
    expect(await screen.findByRole("status")).toHaveTextContent(/no longer available to you/);
    expect(readWorkspaceNotice()).toBeNull();
  });
});

describe("WorkspaceSwitcher fallback race", () => {
  it("shows the notice when a records call dropped the selection while the list was loading", async () => {
    setSelectedWorkspaceId(GONE);
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    const reload = renderSwitcher();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    dropUnavailableWorkspace(); // what a 404 on a records call does
    answer(Response.json({ defaultWorkspaceId: OWN, workspaces: [both.workspaces[0]] }));
    expect(await screen.findByRole("status")).toHaveTextContent(/no longer available to you/);
    expect(reload).not.toHaveBeenCalled();
  });
});

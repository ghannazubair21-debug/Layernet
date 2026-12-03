import { afterEach, describe, expect, it } from "vitest";
import { WORKSPACE_HEADER } from "@/lib/domain/contracts";
import {
  clearWorkspaceNotice,
  dropUnavailableWorkspace,
  getSelectedWorkspaceId,
  readWorkspaceNotice,
  setSelectedWorkspaceId,
  workspaceHeaders,
} from "../workspaceSelection";

const ID = "3d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";

afterEach(() => {
  window.sessionStorage.clear();
});

describe("workspace selection", () => {
  it("starts on the default workspace with no header", () => {
    expect(getSelectedWorkspaceId()).toBeNull();
    expect(workspaceHeaders()).toEqual({});
  });

  it("keeps the choice for this tab only and sends it as the workspace header", () => {
    setSelectedWorkspaceId(ID);
    expect(window.sessionStorage.getItem("layernet-workspace")).toBe(ID);
    expect(window.localStorage.getItem("layernet-workspace")).toBeNull();
    expect(workspaceHeaders()).toEqual({ [WORKSPACE_HEADER]: ID });
    setSelectedWorkspaceId(null);
    expect(workspaceHeaders()).toEqual({});
  });

  it("never stores or sends a value that is not a workspace id", () => {
    setSelectedWorkspaceId("' OR 1=1 --");
    expect(getSelectedWorkspaceId()).toBeNull();
    window.sessionStorage.setItem("layernet-workspace", "not-an-id");
    expect(workspaceHeaders()).toEqual({});
  });

  it("falls back to the default with a notice only when a workspace was selected", () => {
    expect(dropUnavailableWorkspace()).toBe(false);
    expect(readWorkspaceNotice()).toBeNull();
    setSelectedWorkspaceId(ID);
    expect(dropUnavailableWorkspace()).toBe(true);
    expect(getSelectedWorkspaceId()).toBeNull();
    expect(readWorkspaceNotice()).toMatch(/no longer available/);
    clearWorkspaceNotice();
    expect(readWorkspaceNotice()).toBeNull();
  });
});

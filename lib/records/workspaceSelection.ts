/**
 * The workspace this browser tab works in (G9, MILESTONE_B_PLAN_v1 §3.2).
 *
 * Kept in sessionStorage, so each tab chooses for itself and nothing outlives
 * the browser session. Every workspace-scoped request sends the choice in the
 * WORKSPACE_HEADER; with no choice the server uses the user's default (oldest)
 * workspace. The server checks membership on every request, so a stale or
 * edited value can only produce a "Workspace not found" answer, never access.
 */
import { WORKSPACE_HEADER } from "@/lib/domain/contracts";

const SELECTION_KEY = "layernet-workspace";
const NOTICE_KEY = "layernet-workspace-notice";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The server's answer when the requested workspace is not one of the caller's. */
export const WORKSPACE_NOT_FOUND = "Workspace not found.";

export const WORKSPACE_FALLBACK_NOTICE =
  "The workspace you had selected is no longer available to you. You are back in your default workspace.";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    // Storage can be blocked by browser settings; the default workspace still works.
    return null;
  }
}

/** The selected workspace id, or null for the default. A malformed stored value is ignored. */
export function getSelectedWorkspaceId(): string | null {
  const value = storage()?.getItem(SELECTION_KEY) ?? null;
  return value !== null && UUID.test(value) ? value : null;
}

/** Selects a workspace for this tab; null returns to the default. */
export function setSelectedWorkspaceId(workspaceId: string | null): void {
  const store = storage();
  if (!store) return;
  if (workspaceId === null) store.removeItem(SELECTION_KEY);
  else if (UUID.test(workspaceId)) store.setItem(SELECTION_KEY, workspaceId);
}

/** Headers that scope a request to the selected workspace; empty for the default. */
export function workspaceHeaders(): Record<string, string> {
  const workspaceId = getSelectedWorkspaceId();
  return workspaceId ? { [WORKSPACE_HEADER]: workspaceId } : {};
}

/**
 * Called when the server says the selected workspace is not the caller's
 * (removed, or never theirs). Clears the choice and leaves a notice for the
 * selector to show. Returns true if a selection was cleared.
 */
export function dropUnavailableWorkspace(): boolean {
  if (getSelectedWorkspaceId() === null) return false;
  setSelectedWorkspaceId(null);
  storage()?.setItem(NOTICE_KEY, WORKSPACE_FALLBACK_NOTICE);
  return true;
}

/** The pending fallback notice, if any. */
export function readWorkspaceNotice(): string | null {
  return storage()?.getItem(NOTICE_KEY) ?? null;
}

/** Clears the fallback notice once it has been shown. */
export function clearWorkspaceNotice(): void {
  storage()?.removeItem(NOTICE_KEY);
}

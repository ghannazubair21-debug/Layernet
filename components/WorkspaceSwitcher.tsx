"use client";

import { useEffect, useId, useState } from "react";
import type { Role } from "@/lib/domain/contracts";
import { useRecordsMode } from "@/lib/records/RecordsMode";
import { requestRecordsJson } from "@/lib/records/serverRecords";
import {
  clearWorkspaceNotice,
  dropUnavailableWorkspace,
  getSelectedWorkspaceId,
  readWorkspaceNotice,
  setSelectedWorkspaceId,
} from "@/lib/records/workspaceSelection";

export interface WorkspaceOption {
  id: string;
  name: string;
  role: Role;
}

export interface WorkspacesResponse {
  defaultWorkspaceId: string;
  workspaces: WorkspaceOption[];
}

const ROLE_LABELS: Record<Role, string> = { viewer: "Viewer", analyst: "Analyst", lead: "Lead", admin: "Admin" };

/** Reloads the page so every view loads from the newly selected workspace and nothing from the old one stays on screen. */
function reloadPage() {
  window.location.reload();
}

/**
 * Chooses the workspace this tab works in (G9). Shown only to signed-in users
 * with more than one workspace. A selection that is no longer the user's falls
 * back to the default with a notice. The server checks membership on every
 * request; this control only chooses which workspace to ask for.
 */
export default function WorkspaceSwitcher({ reload = reloadPage }: { reload?: () => void }) {
  const mode = useRecordsMode();
  const selectId = useId();
  const [data, setData] = useState<WorkspacesResponse | null>(null);
  const [choice, setChoice] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "server") return;
    let active = true;
    // Read when the list arrives: a records call on this page may have dropped the selection meanwhile.
    const showNotice = () => {
      const pending = readWorkspaceNotice();
      if (pending === null) return;
      setNotice(pending);
      clearWorkspaceNotice();
    };
    requestRecordsJson<WorkspacesResponse>("/api/workspaces")
      .then((value) => {
        if (!active) return;
        const selected = getSelectedWorkspaceId();
        if (selected !== null && !value.workspaces.some((workspace) => workspace.id === selected)) {
          // The pages on screen asked for a workspace that is gone: start again in the default.
          dropUnavailableWorkspace();
          reload();
          return;
        }
        showNotice();
        setData(value);
        setChoice(selected ?? value.defaultWorkspaceId);
      })
      .catch(() => {
        // The pages report their own loading errors; without the list there is simply nothing to switch to.
        if (active) showNotice();
      });
    return () => {
      active = false;
    };
  }, [mode, reload]);

  if (mode !== "server") return null;

  const current = data ? (getSelectedWorkspaceId() ?? data.defaultWorkspaceId) : null;
  const showSelector = data !== null && data.workspaces.length > 1;
  if (!showSelector && !notice) return null;

  return (
    <div className="space-y-2">
      {notice && (
        <p role="status" className="rounded-md bg-[var(--sidebar-hover)] px-2 py-1.5 text-[11px] text-[var(--sidebar-text-strong)]">
          {notice}
        </p>
      )}
      {showSelector && data && (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!choice || choice === current) return;
            setSelectedWorkspaceId(choice === data.defaultWorkspaceId ? null : choice);
            reload();
          }}
        >
          <label htmlFor={selectId} className="block px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--sidebar-text)]/70">
            Workspace
          </label>
          <div className="flex gap-1.5">
            <select
              id={selectId}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              className="min-w-0 flex-1 rounded-md border border-white/10 bg-[var(--sidebar-hover)] px-2 py-1.5 text-xs text-[var(--sidebar-text-strong)]"
            >
              {data.workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name} ({ROLE_LABELS[workspace.role]})
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={choice === current}
              className="rounded-md bg-[var(--sidebar-hover)] px-2 py-1.5 text-xs text-[var(--sidebar-text-strong)] transition-colors hover:bg-[var(--sidebar)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Switch
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

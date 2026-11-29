"use client";

import { useEffect, useState } from "react";
import type { Permission } from "@/lib/domain/contracts";
import { fetchWorkspaceContext, type WorkspaceContext } from "@/lib/records/cases";
import { useRecordsMode } from "@/lib/records/RecordsMode";

export interface WorkspaceContextState {
  context: WorkspaceContext | null;
  error: string | null;
  /** UI hint only: the server authorizes every request. */
  can: (permission: Permission) => boolean;
}

/** The signed-in user's workspace, role and members. Nothing is fetched in local (browser-only) mode. */
export function useWorkspaceContext(): WorkspaceContextState {
  const mode = useRecordsMode();
  const [context, setContext] = useState<WorkspaceContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "server") return;
    let active = true;
    fetchWorkspaceContext()
      .then((value) => active && setContext(value))
      .catch((reason: unknown) => active && setError(reason instanceof Error ? reason.message : "Your workspace could not be loaded."));
    return () => {
      active = false;
    };
  }, [mode]);

  return {
    context,
    error,
    can: (permission) => Boolean(context?.me.permissions.includes(permission)),
  };
}

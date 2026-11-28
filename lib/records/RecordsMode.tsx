"use client";

import { createContext, useContext } from "react";

/**
 * Where transaction history lives for this page load.
 * - "server": signed-in session; the workspace records APIs are the source of truth.
 * - "local": no sign-in configured (the dev-only E2E bypass): this browser's storage, as before.
 * Chosen once on the server (app/layout.tsx) from the authentication mode.
 */
export type RecordsMode = "server" | "local";

const RecordsModeContext = createContext<RecordsMode>("local");

export function RecordsModeProvider({ mode, children }: { mode: RecordsMode; children: React.ReactNode }) {
  return <RecordsModeContext.Provider value={mode}>{children}</RecordsModeContext.Provider>;
}

export function useRecordsMode(): RecordsMode {
  return useContext(RecordsModeContext);
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@clerk/nextjs";
import { UserPlus } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import { ErrorNotice } from "@/components/cases/CaseUi";
import { ROLE_LABELS, acceptInvitation, tokenFromHash, type AcceptResult } from "@/lib/records/members";
import { setSelectedWorkspaceId } from "@/lib/records/workspaceSelection";

/** Kept for this tab only, so the link survives the sign-in round trip (the fragment does not). */
const PENDING_KEY = "layernet-pending-invitation";

function pendingStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Takes the token out of the address bar (so it is not kept in history) and remembers it for this tab. */
export function takeInvitationToken(location: Pick<Location, "hash" | "pathname" | "search">, history: Pick<History, "replaceState">): string | null {
  const store = pendingStore();
  const fromHash = tokenFromHash(location.hash);
  if (location.hash) history.replaceState(null, "", `${location.pathname}${location.search}`);
  if (fromHash) {
    store?.setItem(PENDING_KEY, fromHash);
    return fromHash;
  }
  return tokenFromHash(store?.getItem(PENDING_KEY) ?? "");
}

export function forgetInvitationToken() {
  pendingStore()?.removeItem(PENDING_KEY);
}

type State =
  | { kind: "reading" }
  | { kind: "missing" }
  | { kind: "ready"; token: string }
  | { kind: "accepting"; token: string }
  | { kind: "accepted"; result: AcceptResult }
  | { kind: "failed"; message: string };

export default function InviteAcceptance() {
  const { isLoaded, isSignedIn } = useAuth();
  const [state, setState] = useState<State>({ kind: "reading" });

  useEffect(() => {
    const token = takeInvitationToken(window.location, window.history);
    // Reading the address bar is only possible after mount; one state update, no cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(token ? { kind: "ready", token } : { kind: "missing" });
    // Opening another link while this page is open changes only the fragment, which does not reload the page.
    const onHashChange = () => {
      const next = tokenFromHash(window.location.hash);
      if (!next) return;
      takeInvitationToken(window.location, window.history);
      setState({ kind: "ready", token: next });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const accept = async (token: string) => {
    setState({ kind: "accepting", token });
    try {
      const result = await acceptInvitation(token);
      forgetInvitationToken();
      setSelectedWorkspaceId(result.workspaceId);
      setState({ kind: "accepted", result });
    } catch (reason) {
      forgetInvitationToken();
      setState({ kind: "failed", message: reason instanceof Error && reason.message ? reason.message : "The invitation could not be accepted." });
    }
  };

  const back = encodeURIComponent("/invite");

  return (
    <section className="mx-auto max-w-xl space-y-5">
      <PageHeader eyebrow="Workspace" title="Join a workspace" subtitle="Accept an invitation link an admin sent you." />
      <Panel className="ln-enter">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--rose-tint)] text-[var(--primary)]">
            <UserPlus aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 flex-1 space-y-3">
            {state.kind === "reading" || !isLoaded ? (
              <p role="status" className="text-sm text-[var(--muted-text)]">Checking your invitation…</p>
            ) : state.kind === "missing" ? (
              <p className="text-sm text-[var(--text)]">
                This page needs the full invitation link. Open the link exactly as the admin sent it, or ask them for a new one.
              </p>
            ) : state.kind === "failed" ? (
              <>
                <ErrorNotice>{state.message}</ErrorNotice>
                <Link href="/dashboard" className="text-sm font-medium text-[var(--primary)] hover:text-[var(--primary-hover)]">Go to dashboard →</Link>
              </>
            ) : state.kind === "accepted" ? (
              <>
                <p role="status" className="text-sm text-[var(--success-text)]">
                  {state.result.alreadyMember
                    ? "You are already a member of this workspace; your role did not change."
                    : `You joined the workspace as ${ROLE_LABELS[state.result.role]}.`}{" "}
                  This tab now works in that workspace.
                </p>
                <Link href="/dashboard" className="layernet-button layernet-button--primary inline-flex px-4 py-2 text-sm">Open dashboard</Link>
              </>
            ) : !isSignedIn ? (
              <>
                <p className="text-sm text-[var(--text)]">Sign in or create an account to accept this invitation. The link is kept in this tab while you do.</p>
                <div className="flex flex-wrap gap-2">
                  <Link href={`/sign-in?redirect_url=${back}`} className="layernet-button layernet-button--primary px-4 py-2 text-sm">Sign in</Link>
                  <Link href={`/sign-up?redirect_url=${back}`} className="layernet-button px-4 py-2 text-sm">Create account</Link>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-[var(--text)]">
                  You have an invitation to join a LayerNet workspace. Accepting adds you with the role the admin chose. Each link works once.
                </p>
                <button
                  type="button"
                  disabled={state.kind === "accepting"}
                  onClick={() => void accept(state.token)}
                  className="layernet-button layernet-button--primary px-4 py-2 text-sm disabled:opacity-50"
                >
                  {state.kind === "accepting" ? "Accepting…" : "Accept invitation"}
                </button>
              </>
            )}
          </div>
        </div>
      </Panel>
    </section>
  );
}

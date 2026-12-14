"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
import Panel from "@/components/Panel";
import { ErrorNotice } from "@/components/cases/CaseUi";
import MemberList from "@/components/members/MemberList";
import { InvitationList, InviteForm } from "@/components/members/Invitations";
import type { Role, WorkspaceInvitation } from "@/lib/domain/contracts";
import {
  ROLE_LABELS,
  changeMemberRole,
  createInvitation,
  fetchInvitations,
  fetchMembers,
  inviteLink,
  removeMember,
  revokeInvitation,
  wouldRemoveLastAdmin,
  type MemberDetail,
} from "@/lib/records/members";
import { useWorkspaceContext } from "@/lib/records/useWorkspaceContext";
import { setSelectedWorkspaceId } from "@/lib/records/workspaceSelection";

const errorText = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

/**
 * After leaving, start again in the default workspace (a new personal one if this was the last).
 * A full page load on purpose: nothing loaded from the workspace just left may stay in memory.
 */
function goToDefaultWorkspace() {
  window.location.assign(new URL("/dashboard", window.location.origin).toString());
}

/**
 * Members and invitations of the current workspace (B4, DR-01). Admins see
 * every member and invitation; everyone can leave. The server authorizes every
 * call; the controls shown follow the caller's permissions only as a hint.
 */
export default function WorkspaceMembers({ afterLeave = goToDefaultWorkspace }: { afterLeave?: () => void }) {
  const { context, error: contextError, can } = useWorkspaceContext();
  const isAdmin = can("workspace.manage-members");
  const [members, setMembers] = useState<MemberDetail[] | null>(null);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [nextMembers, nextInvitations] = await Promise.all([fetchMembers(), fetchInvitations()]);
      setMembers(nextMembers);
      setInvitations(nextInvitations);
    } catch (reason) {
      setLoadError(errorText(reason, "Members could not be loaded. Try again shortly."));
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    Promise.all([fetchMembers(), fetchInvitations()])
      .then(([nextMembers, nextInvitations]) => {
        if (!active) return;
        setMembers(nextMembers);
        setInvitations(nextInvitations);
      })
      .catch((reason: unknown) => active && setLoadError(errorText(reason, "Members could not be loaded. Try again shortly.")));
    return () => {
      active = false;
    };
  }, [isAdmin]);

  /** Runs one change, shows its outcome and reloads the lists. */
  const run = async (action: () => Promise<string>, fallback: string, { reload = true }: { reload?: boolean } = {}) => {
    setBusy(true);
    setNotice(null);
    setActionError(null);
    try {
      setNotice(await action());
      if (reload && isAdmin) await load();
    } catch (reason) {
      setActionError(errorText(reason, fallback));
    } finally {
      setBusy(false);
    }
  };

  if (contextError) return <Panel title="Workspace members" className="ln-enter"><ErrorNotice>{contextError}</ErrorNotice></Panel>;
  if (!context) {
    return (
      <Panel title="Workspace members" className="ln-enter">
        <p role="status" className="text-sm text-[var(--muted-text)]">Loading your workspace…</p>
      </Panel>
    );
  }

  const me = context.me;
  const lastAdmin = members ? wouldRemoveLastAdmin(members, me.userId, null) : me.role === "admin" && context.members.filter((m) => m.role === "admin").length <= 1;

  const leave = () =>
    run(async () => {
      await removeMember(me.userId);
      setSelectedWorkspaceId(null);
      afterLeave();
      return `You left ${context.workspace.name}.`;
    }, "You could not leave this workspace. Try again shortly.", { reload: false });

  return (
    <Panel title="Workspace members" subtitle={`${context.workspace.name} · you are ${ROLE_LABELS[me.role]}`} className="ln-enter lg:col-span-2">
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--rose-tint)] text-[var(--primary)]">
            <Users aria-hidden="true" className="size-5" />
          </span>
          <p className="text-sm text-[var(--muted-text)]">
            {isAdmin
              ? "Invite people with a single-use link, change roles and remove members. Every change is checked on the server and recorded in the audit log."
              : "Only admins can invite or manage members. You can leave this workspace at any time."}
          </p>
        </div>

        {notice ? <p role="status" className="rounded-lg bg-[var(--success-tint)] px-4 py-3 text-sm text-[var(--success-text)]">{notice}</p> : null}
        {actionError ? <ErrorNotice>{actionError}</ErrorNotice> : null}

        {isAdmin ? (
          loadError ? (
            <div className="space-y-2">
              <ErrorNotice>{loadError}</ErrorNotice>
              <button type="button" className="layernet-button px-3 py-1.5 text-xs" onClick={() => void load()}>
                Try again
              </button>
            </div>
          ) : members === null || invitations === null ? (
            <p role="status" className="text-sm text-[var(--muted-text)]">Loading members…</p>
          ) : (
            <>
              <section aria-labelledby="members-heading" className="space-y-2">
                <h3 id="members-heading" className="text-sm font-semibold text-[var(--text)]">Members ({members.length})</h3>
                <MemberList
                  members={members}
                  meId={me.userId}
                  busy={busy}
                  onChangeRole={(member, role: Role) =>
                    run(async () => {
                      const result = await changeMemberRole(member.userId, role);
                      return result.changed ? `${member.displayName} is now ${ROLE_LABELS[result.role]}.` : `${member.displayName} already had that role.`;
                    }, "The role could not be changed.")
                  }
                  onRemove={(member) =>
                    run(async () => {
                      await removeMember(member.userId);
                      return `${member.displayName} was removed from the workspace.`;
                    }, "The member could not be removed.")
                  }
                />
              </section>
              <section aria-labelledby="invite-heading" className="space-y-2">
                <h3 id="invite-heading" className="text-sm font-semibold text-[var(--text)]">Invite someone</h3>
                <InviteForm
                  busy={busy}
                  link={link}
                  onCreate={(role, days) =>
                    run(async () => {
                      const created = await createInvitation(role, days);
                      setLink(inviteLink(window.location.origin, created.invitePath));
                      return `Invitation for a new ${ROLE_LABELS[role]} created.`;
                    }, "The invitation could not be created.")
                  }
                />
              </section>
              <section aria-labelledby="invitations-heading" className="space-y-2">
                <h3 id="invitations-heading" className="text-sm font-semibold text-[var(--text)]">Invitations</h3>
                <InvitationList
                  invitations={invitations}
                  busy={busy}
                  onRevoke={(invitation) =>
                    run(async () => {
                      await revokeInvitation(invitation.id);
                      setLink(null);
                      return "Invitation revoked. Its link no longer works.";
                    }, "The invitation could not be revoked.")
                  }
                />
              </section>
            </>
          )
        ) : null}

        <section aria-labelledby="leave-heading" className="space-y-2 border-t border-[var(--border)] pt-4">
          <h3 id="leave-heading" className="text-sm font-semibold text-[var(--text)]">Leave this workspace</h3>
          {lastAdmin ? (
            <p className="text-xs text-[var(--muted-text)]">You are the only admin. Make another member an admin before you leave.</p>
          ) : confirmLeave ? (
            <div role="group" aria-label="Confirm leaving" className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--danger-tint)] p-3">
              <p className="text-sm text-[var(--danger-text)]">
                Leave {context.workspace.name}? You lose access to its records and cases. If it is your only workspace, you get a new, empty personal workspace.
              </p>
              <button type="button" disabled={busy} onClick={() => void leave()} className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-semibold text-[var(--surface)] disabled:opacity-50">
                Yes, leave
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirmLeave(false)} className="layernet-button px-3 py-1.5 text-xs">
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmLeave(true)} className="layernet-button px-3 py-1.5 text-xs text-[var(--danger)]">
              Leave workspace
            </button>
          )}
        </section>
      </div>
    </Panel>
  );
}

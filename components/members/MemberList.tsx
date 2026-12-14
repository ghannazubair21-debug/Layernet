"use client";

import { useId, useState } from "react";
import type { Role } from "@/lib/domain/contracts";
import { formatCaseTime } from "@/components/cases/CaseUi";
import { ROLE_LABELS, ROLE_ORDER, wouldRemoveLastAdmin, type MemberDetail } from "@/lib/records/members";

type Pending = { userId: string; kind: "role"; role: Role } | { userId: string; kind: "remove" } | null;

/**
 * The workspace's members with role change and removal (admin view). The
 * server decides every change; the last-admin hint only explains in advance
 * why the server would refuse.
 */
export default function MemberList({
  members,
  meId,
  busy,
  onChangeRole,
  onRemove,
}: {
  members: readonly MemberDetail[];
  meId: string;
  busy: boolean;
  onChangeRole: (member: MemberDetail, role: Role) => Promise<void>;
  onRemove: (member: MemberDetail) => Promise<void>;
}) {
  const [pending, setPending] = useState<Pending>(null);
  const [draft, setDraft] = useState<Record<string, Role>>({});
  const baseId = useId();

  if (members.length === 0) {
    return <p className="text-sm text-[var(--muted-text)]">No members found in this workspace.</p>;
  }

  return (
    <ul className="divide-y divide-[var(--border)]" aria-label="Workspace members">
      {members.map((member) => {
        const selectId = `${baseId}-${member.userId}`;
        const chosen = draft[member.userId] ?? member.role;
        const isMe = member.userId === meId;
        const lastAdminBlocksRole = wouldRemoveLastAdmin(members, member.userId, chosen);
        const lastAdminBlocksRemoval = wouldRemoveLastAdmin(members, member.userId, null);
        const confirming = pending?.userId === member.userId ? pending : null;
        return (
          <li key={member.userId} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[var(--text)]">
                {member.displayName}
                {isMe ? <span className="ml-1.5 text-xs font-normal text-[var(--muted-text)]">(you)</span> : null}
              </p>
              <p className="text-xs text-[var(--muted-text)]">
                {ROLE_LABELS[member.role]} · since {formatCaseTime(member.grantedAt)}
                {member.disabled ? " · account disabled" : ""}
              </p>
            </div>

            {confirming ? (
              <div role="group" aria-label={`Confirm change for ${member.displayName}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--warning-tint)] px-3 py-2">
                <p className="text-xs text-[var(--text)]">
                  {confirming.kind === "remove"
                    ? `Remove ${member.displayName} from this workspace? Their past case activity stays.`
                    : `Make ${member.displayName} ${ROLE_LABELS[confirming.role]}?${confirming.role === "admin" ? " Admins can invite, remove and change the role of every member." : ""}`}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  className="layernet-button layernet-button--primary px-3 py-1.5 text-xs disabled:opacity-50"
                  onClick={() => {
                    const action = confirming.kind === "remove" ? onRemove(member) : onChangeRole(member, confirming.role);
                    void action.finally(() => {
                      setPending(null);
                      setDraft((current) => {
                        const next = { ...current };
                        delete next[member.userId];
                        return next;
                      });
                    });
                  }}
                >
                  {confirming.kind === "remove" ? "Yes, remove" : "Yes, change role"}
                </button>
                <button type="button" disabled={busy} className="layernet-button px-3 py-1.5 text-xs" onClick={() => setPending(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label htmlFor={selectId} className="sr-only">
                    Role for {member.displayName}
                  </label>
                  <select
                    id={selectId}
                    value={chosen}
                    disabled={busy}
                    aria-describedby={lastAdminBlocksRole ? `${selectId}-hint` : undefined}
                    onChange={(event) => setDraft((current) => ({ ...current, [member.userId]: event.target.value as Role }))}
                    className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                  >
                    {ROLE_ORDER.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy || chosen === member.role || lastAdminBlocksRole}
                  className="layernet-button px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => setPending({ userId: member.userId, kind: "role", role: chosen })}
                >
                  Change role
                </button>
                {isMe ? null : (
                  <button
                    type="button"
                    disabled={busy || lastAdminBlocksRemoval}
                    className="layernet-button px-3 py-1.5 text-xs text-[var(--danger)] disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => setPending({ userId: member.userId, kind: "remove" })}
                  >
                    Remove
                  </button>
                )}
                {lastAdminBlocksRole ? (
                  <p id={`${selectId}-hint`} className="w-full text-xs text-[var(--warning-text)]">
                    A workspace needs at least one admin. Make someone else an admin first.
                  </p>
                ) : null}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

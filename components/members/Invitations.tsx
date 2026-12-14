"use client";

import { useId, useState } from "react";
import { Copy } from "lucide-react";
import type { Role, WorkspaceInvitation } from "@/lib/domain/contracts";
import { FormField, describedBy, formatCaseTime, inputClass } from "@/components/cases/CaseUi";
import {
  INVITATION_DAY_LIMITS,
  INVITATION_STATUS_LABELS,
  ROLE_LABELS,
  ROLE_ORDER,
  sortInvitations,
} from "@/lib/records/members";

const STATUS_STYLES: Record<WorkspaceInvitation["status"], string> = {
  open: "bg-[var(--info-tint)] text-[var(--info-text)]",
  used: "bg-[var(--success-tint)] text-[var(--success-text)]",
  revoked: "bg-[var(--surface-strong)] text-[var(--muted-text)]",
  expired: "bg-[var(--surface-strong)] text-[var(--muted-text)]",
};

/** Validates the expiry field; returns an error message or null. */
export function expiryError(value: string): string | null {
  if (value.trim() === "") return "Enter how many days the link stays valid.";
  const days = Number(value);
  if (!Number.isInteger(days) || days < INVITATION_DAY_LIMITS.min || days > INVITATION_DAY_LIMITS.max) {
    return `Choose a whole number of days from ${INVITATION_DAY_LIMITS.min} to ${INVITATION_DAY_LIMITS.max}.`;
  }
  return null;
}

/** Creates a single-use invitation link. The link is shown once, right after creation. */
export function InviteForm({
  busy,
  link,
  onCreate,
}: {
  busy: boolean;
  /** The full link of the invitation just created, or null. */
  link: string | null;
  onCreate: (role: Role, expiresInDays: number) => Promise<void>;
}) {
  const id = useId();
  const [role, setRole] = useState<Role>("analyst");
  const [days, setDays] = useState(String(INVITATION_DAY_LIMITS.default));
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  const [errors, setErrors] = useState<{ days?: string; admin?: string }>({});
  const [copied, setCopied] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next = { days: expiryError(days) ?? undefined, admin: role === "admin" && !confirmAdmin ? "Confirm that this person should become an admin." : undefined };
    setErrors(next);
    if (next.days || next.admin) return;
    setCopied(false);
    await onCreate(role, Number(days));
    setConfirmAdmin(false);
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-4">
      <form noValidate onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-start">
        <FormField id={`${id}-role`} label="Role" required>
          <select id={`${id}-role`} value={role} disabled={busy} onChange={(event) => setRole(event.target.value as Role)} className={inputClass}>
            {ROLE_ORDER.map((value) => (
              <option key={value} value={value}>
                {ROLE_LABELS[value]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id={`${id}-days`} label="Valid for (days)" required error={errors.days}>
          <input
            id={`${id}-days`}
            type="number"
            inputMode="numeric"
            min={INVITATION_DAY_LIMITS.min}
            max={INVITATION_DAY_LIMITS.max}
            value={days}
            disabled={busy}
            required
            aria-invalid={errors.days ? true : undefined}
            aria-describedby={describedBy(`${id}-days`, { error: errors.days })}
            onChange={(event) => setDays(event.target.value)}
            className={inputClass}
          />
        </FormField>
        <button type="submit" disabled={busy} className="layernet-button layernet-button--primary px-4 py-2.5 text-sm disabled:opacity-50 sm:mt-7">
          Create invitation link
        </button>
        {role === "admin" ? (
          <div className="sm:col-span-3">
            <label className="flex items-start gap-2 text-sm text-[var(--text)]">
              <input
                type="checkbox"
                checked={confirmAdmin}
                onChange={(event) => setConfirmAdmin(event.target.checked)}
                aria-invalid={errors.admin ? true : undefined}
                aria-describedby={errors.admin ? `${id}-admin-error` : undefined}
                className="mt-0.5 size-4 accent-[var(--primary)]"
              />
              The person who uses this link becomes an admin and can invite, remove and change the role of every member.
            </label>
            {errors.admin ? (
              <p id={`${id}-admin-error`} className="mt-1.5 text-xs font-medium text-[var(--danger)]">
                {errors.admin}
              </p>
            ) : null}
          </div>
        ) : null}
      </form>

      {link ? (
        <div role="status" className="rounded-lg border border-[var(--success)]/40 bg-[var(--success-tint)] p-3">
          <p className="text-sm font-medium text-[var(--text)]">Invitation link created. Copy it now: it is shown only once.</p>
          <p className="mt-1 text-xs text-[var(--muted-text)]">Anyone with the link can join once while it is valid. Send it privately.</p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <label htmlFor={`${id}-link`} className="sr-only">
              Invitation link
            </label>
            <input id={`${id}-link`} readOnly value={link} onFocus={(event) => event.target.select()} className={`${inputClass} mt-0 font-mono text-xs`} />
            <button type="button" onClick={() => void copy()} className="layernet-button shrink-0 px-3 py-2 text-xs">
              <Copy aria-hidden="true" className="size-3.5" /> {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Every invitation of the workspace with its status; open ones can be revoked. */
export function InvitationList({
  invitations,
  busy,
  onRevoke,
}: {
  invitations: readonly WorkspaceInvitation[];
  busy: boolean;
  onRevoke: (invitation: WorkspaceInvitation) => Promise<void>;
}) {
  if (invitations.length === 0) {
    return <p className="text-sm text-[var(--muted-text)]">No invitations yet.</p>;
  }
  return (
    <ul className="divide-y divide-[var(--border)]" aria-label="Invitations">
      {sortInvitations(invitations).map((invitation) => (
        <li key={invitation.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm text-[var(--text)]">
              <span className={`mr-2 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[invitation.status]}`}>
                {INVITATION_STATUS_LABELS[invitation.status]}
              </span>
              {ROLE_LABELS[invitation.role]}
            </p>
            <p className="mt-0.5 text-xs text-[var(--muted-text)]">
              Created {formatCaseTime(invitation.createdAt)} ·{" "}
              {invitation.status === "used" && invitation.usedAt
                ? `accepted ${formatCaseTime(invitation.usedAt)}`
                : invitation.status === "revoked" && invitation.revokedAt
                  ? `revoked ${formatCaseTime(invitation.revokedAt)}`
                  : `${invitation.status === "expired" ? "expired" : "expires"} ${formatCaseTime(invitation.expiresAt)}`}
            </p>
          </div>
          {invitation.status === "open" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRevoke(invitation)}
              className="layernet-button self-start px-3 py-1.5 text-xs text-[var(--danger)] disabled:opacity-50 sm:self-auto"
            >
              Revoke
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

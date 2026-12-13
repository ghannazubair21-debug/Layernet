/**
 * Server-side authorization: authenticated identity → LayerNet user →
 * workspace membership → role → permission (DATA_CONTRACT_v1 §4, D2, D3).
 *
 * Pure with respect to its inputs (database + identity), so it is tested
 * against a real Postgres engine without Clerk. The UI may hide controls but
 * is never the enforcement point; every API route calls this.
 *
 * Identity comes only from the authentication provider (issuer + subject).
 * Transaction data such as a user-entered accountId is never an identity.
 */
import { roleCan, type Permission, type Role, type User, type Workspace } from "@/lib/domain/contracts";
import type { Database } from "@/lib/server/db/database";
import {
  createWorkspace,
  findUserByIdentity,
  grantMembership,
  listMembershipsForUser,
  upsertUserByIdentity,
  type WorkspaceMembership,
} from "@/lib/server/db/repository";

export interface Identity {
  issuer: string;
  subject: string;
}

export interface AccessContext {
  user: User;
  workspace: Workspace;
  role: Role;
  /** Every workspace the user belongs to, for a workspace switcher. */
  memberships: WorkspaceMembership[];
}

export class AccessError extends Error {
  constructor(
    readonly status: 403 | 404,
    message: string,
  ) {
    super(message);
    this.name = "AccessError";
  }
}

/** Optional profile lookup, called only when the user is seen for the first time. */
export type ProfileLoader = () => Promise<{ displayName: string }>;

const FALLBACK_DISPLAY_NAME = "LayerNet user";

/**
 * Finds the user for this identity. On first sign-in, creates the user, a
 * personal workspace, and an admin membership for them in one transaction,
 * serialised per identity so two simultaneous first requests cannot create
 * two personal workspaces.
 */
export async function ensureUser(db: Database, identity: Identity, loadProfile?: ProfileLoader): Promise<User> {
  const existing = await findUserByIdentity(db, identity.issuer, identity.subject);
  if (existing) return existing;

  let displayName = FALLBACK_DISPLAY_NAME;
  try {
    const profile = await loadProfile?.();
    if (profile?.displayName.trim()) displayName = profile.displayName.trim().slice(0, 120);
  } catch {
    // Profile lookup is cosmetic; never block sign-in on it.
  }

  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`layernet:user:${identity.issuer}|${identity.subject}`]);
    const user = await upsertUserByIdentity(tx, { ...identity, displayName });
    if ((await listMembershipsForUser(tx, user.id)).length === 0) {
      const workspace = await createWorkspace(tx, { name: `${displayName}'s workspace`.slice(0, 120) });
      await grantMembership(tx, { workspaceId: workspace.id, userId: user.id, role: "admin", grantedBy: user.id });
    }
    return user;
  });
}

/** Serialised per identity, like the first sign-in, so two requests cannot create two workspaces. */
async function restorePersonalWorkspace(db: Database, identity: Identity, user: User): Promise<WorkspaceMembership[]> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`layernet:user:${identity.issuer}|${identity.subject}`]);
    const current = await listMembershipsForUser(tx, user.id);
    if (current.length > 0) return current;
    const workspace = await createWorkspace(tx, { name: `${user.displayName}'s workspace`.slice(0, 120) });
    await grantMembership(tx, { workspaceId: workspace.id, userId: user.id, role: "admin", grantedBy: user.id });
    return listMembershipsForUser(tx, user.id);
  });
}

/**
 * Resolves which workspace this request acts in and the caller's role there.
 * A requested workspace the user is not a member of is reported as not found,
 * so its existence is not revealed.
 */
export async function resolveAccess(
  db: Database,
  identity: Identity,
  requestedWorkspaceId: string | null,
  loadProfile?: ProfileLoader,
): Promise<AccessContext> {
  const user = await ensureUser(db, identity, loadProfile);
  if (user.disabledAt !== null) throw new AccessError(403, "This account is disabled.");

  let memberships = await listMembershipsForUser(db, user.id);
  if (memberships.length === 0) {
    // Someone who left or was removed from every workspace gets a new personal
    // workspace, as on first sign-in, so they can keep working and accept invitations.
    memberships = await restorePersonalWorkspace(db, identity, user);
  }
  if (memberships.length === 0) throw new AccessError(403, "You are not a member of any workspace.");

  const selected = requestedWorkspaceId
    ? memberships.find((entry) => entry.workspace.id === requestedWorkspaceId)
    : memberships[0];
  if (!selected) throw new AccessError(404, "Workspace not found.");

  return { user, workspace: selected.workspace, role: selected.membership.role, memberships };
}

export function requirePermission(context: Pick<AccessContext, "role">, permission: Permission): void {
  if (!roleCan(context.role, permission)) {
    throw new AccessError(403, "Your role in this workspace does not allow this action.");
  }
}

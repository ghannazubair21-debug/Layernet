import "server-only";
import { auth, currentUser } from "@clerk/nextjs/server";
import type { Permission, Role } from "@/lib/domain/contracts";
import { DatabaseUnavailableError } from "@/lib/server/db/database";
import { getDatabase } from "@/lib/server/db/neon";
import { AccessError, requirePermission, resolveAccess, type AccessContext } from "./access";
import { TEST_BYPASS_IDENTITY, authMode, isLoopbackHost } from "./mode";

/** Header a client sends to choose the workspace a request acts in. */
export const WORKSPACE_HEADER = "x-layernet-workspace";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface RequestPrincipal {
  /** Stable key for per-user limits: the LayerNet user id (or the fixed test identity). */
  userKey: string;
  /** Stable key for per-workspace limits. */
  workspaceKey: string;
  role: Role;
  /** Present for real sessions; absent in dev-only test-bypass mode. */
  access: AccessContext | null;
}

export type AuthorizeResult = { ok: true; principal: RequestPrincipal } | { ok: false; response: Response };

const deny = (status: number, error: string): AuthorizeResult => ({
  ok: false,
  response: Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } }),
});

/**
 * Authenticates the request and checks the caller's permission in the chosen
 * workspace. Failures return a generic JSON error and never internal details.
 */
export async function authorizeRequest(request: Request, permission: Permission): Promise<AuthorizeResult> {
  const mode = authMode();
  if (mode === "unconfigured") return deny(503, "Authentication is not configured on this server.");
  if (mode === "test-bypass") {
    if (!isLoopbackHost(request.headers.get("host"))) return deny(503, "Authentication is not configured on this server.");
    const role: Role = "analyst";
    try {
      requirePermission({ role }, permission);
    } catch {
      return deny(403, "Your role in this workspace does not allow this action.");
    }
    return {
      ok: true,
      principal: { userKey: `${TEST_BYPASS_IDENTITY.subject}`, workspaceKey: "e2e-test-workspace", role, access: null },
    };
  }

  const session = await auth();
  const issuer = session.sessionClaims?.iss;
  if (!session.userId || typeof issuer !== "string") return deny(401, "Sign in required.");

  const requested = request.headers.get(WORKSPACE_HEADER);
  if (requested !== null && !UUID.test(requested)) return deny(400, "Invalid workspace id.");

  try {
    const access = await resolveAccess(getDatabase(), { issuer, subject: session.userId }, requested, async () => {
      const user = await currentUser();
      return { displayName: user?.fullName || user?.username || "" };
    });
    requirePermission(access, permission);
    return {
      ok: true,
      principal: { userKey: access.user.id, workspaceKey: access.workspace.id, role: access.role, access },
    };
  } catch (error) {
    if (error instanceof AccessError) return deny(error.status, error.message);
    if (error instanceof DatabaseUnavailableError) return deny(503, "The workspace service is unavailable.");
    console.error(`[layernet:auth] access check failed (${error instanceof Error ? error.name : "unknown"}).`);
    return deny(503, "The workspace service is unavailable. Retry shortly.");
  }
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// White-box tests of authorizeRequest: every branch of the per-request access check.
// Clerk and the database lookup are replaced; the permission matrix and error types are real.
vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  session: { userId: null as string | null, sessionClaims: undefined as undefined | { iss?: unknown } },
  user: null as null | { fullName?: string | null; username?: string | null },
  resolve: null as null | ((...args: unknown[]) => Promise<unknown>),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => state.session),
  currentUser: vi.fn(async () => state.user),
}));
vi.mock("@/lib/server/db/neon", () => ({ getDatabase: vi.fn(() => ({ fake: "db" })) }));
vi.mock("@/lib/server/auth/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/auth/access")>();
  return { ...actual, resolveAccess: vi.fn((...args: unknown[]) => state.resolve!(...args)) };
});

import { AccessError, resolveAccess } from "@/lib/server/auth/access";
import { WORKSPACE_HEADER, authorizeRequest } from "@/lib/server/auth/requestAccess";
import { DatabaseUnavailableError } from "@/lib/server/db/database";

const WORKSPACE = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ISSUER = "https://clerk.example.test";

function request(host = "layernet.example.test", headers: Record<string, string> = {}): Request {
  return new Request(`https://${host}/api/transactions`, { headers: { host, ...headers } });
}

function access(role: "viewer" | "analyst" | "lead" | "admin") {
  return {
    user: { id: "user-1" },
    workspace: { id: WORKSPACE },
    role,
    memberships: [],
  };
}

async function errorOf(result: Awaited<ReturnType<typeof authorizeRequest>>) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a denial");
  expect(result.response.headers.get("Cache-Control")).toBe("no-store");
  return { status: result.response.status, body: (await result.response.json()) as { error: string } };
}

function clerkMode() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("LAYERNET_E2E_AUTH_BYPASS", "");
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_placeholder");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_placeholder");
}

beforeEach(() => {
  state.session = { userId: "clerk-user-1", sessionClaims: { iss: ISSUER } };
  state.user = { fullName: "Test Analyst", username: "analyst" };
  state.resolve = async () => access("analyst");
  vi.mocked(resolveAccess).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("authorizeRequest: server not configured", () => {
  it("fails closed with 503 when no Clerk keys are set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LAYERNET_E2E_AUTH_BYPASS", "");
    vi.stubEnv("CLERK_SECRET_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "");
    const { status, body } = await errorOf(await authorizeRequest(request(), "transaction.read"));
    expect(status).toBe(503);
    expect(body.error).toBe("Authentication is not configured on this server.");
    expect(resolveAccess).not.toHaveBeenCalled();
  });

  it("ignores the test bypass flag in a production build", async () => {
    clerkMode();
    vi.stubEnv("LAYERNET_E2E_AUTH_BYPASS", "1");
    state.session = { userId: null, sessionClaims: undefined };
    const { status } = await errorOf(await authorizeRequest(request("127.0.0.1:3000"), "transaction.read"));
    expect(status).toBe(401);
  });
});

describe("authorizeRequest: development test bypass", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("LAYERNET_E2E_AUTH_BYPASS", "1");
  });

  it.each(["127.0.0.1:3000", "localhost:3100", "[::1]:3000"])("accepts the fixed analyst identity on loopback host %s", async (host) => {
    const result = await authorizeRequest(request(host), "assessment.create");
    expect(result).toEqual({
      ok: true,
      principal: { userKey: "e2e-test-user", workspaceKey: "e2e-test-workspace", role: "analyst", access: null },
    });
    expect(resolveAccess).not.toHaveBeenCalled();
  });

  it.each(["layernet.vercel.app", "127.0.0.1.evil.example", "localhost.example"])("refuses the bypass for non-loopback host %s", async (host) => {
    const { status } = await errorOf(await authorizeRequest(request(host), "transaction.read"));
    expect(status).toBe(503);
  });

  it("still applies the analyst permission matrix", async () => {
    const { status, body } = await errorOf(await authorizeRequest(request("127.0.0.1:3000"), "workspace.manage-members"));
    expect(status).toBe(403);
    expect(body.error).toBe("Your role in this workspace does not allow this action.");
  });
});

describe("authorizeRequest: Clerk sessions", () => {
  beforeEach(clerkMode);

  it("returns 401 without a signed-in user", async () => {
    state.session = { userId: null, sessionClaims: { iss: ISSUER } };
    const { status, body } = await errorOf(await authorizeRequest(request(), "transaction.read"));
    expect(status).toBe(401);
    expect(body.error).toBe("Sign in required.");
  });

  it("returns 401 when the session has no issuer claim", async () => {
    state.session = { userId: "clerk-user-1", sessionClaims: { iss: 42 } };
    const { status } = await errorOf(await authorizeRequest(request(), "transaction.read"));
    expect(status).toBe(401);
    expect(resolveAccess).not.toHaveBeenCalled();
  });

  it.each(["not-a-uuid", "7c9e6679-7425-40de-944b-e07fc1f90ae", "' OR 1=1 --"])("rejects workspace header %j with 400 before any lookup", async (value) => {
    const { status, body } = await errorOf(await authorizeRequest(request(undefined, { [WORKSPACE_HEADER]: value }), "transaction.read"));
    expect(status).toBe(400);
    expect(body.error).toBe("Invalid workspace id.");
    expect(resolveAccess).not.toHaveBeenCalled();
  });

  it("resolves the user by issuer and subject in the requested workspace", async () => {
    const result = await authorizeRequest(request(undefined, { [WORKSPACE_HEADER]: WORKSPACE }), "transaction.read");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.principal).toMatchObject({ userKey: "user-1", workspaceKey: WORKSPACE, role: "analyst" });
    expect(result.principal.access).not.toBeNull();
    const [db, identity, requested] = vi.mocked(resolveAccess).mock.calls[0];
    expect(db).toEqual({ fake: "db" });
    expect(identity).toEqual({ issuer: ISSUER, subject: "clerk-user-1" });
    expect(requested).toBe(WORKSPACE);
  });

  it("passes null when no workspace is requested", async () => {
    await authorizeRequest(request(), "transaction.read");
    expect(vi.mocked(resolveAccess).mock.calls[0][2]).toBeNull();
  });

  it("loads a display name for first-time users from Clerk, falling back to the username", async () => {
    state.resolve = async (...args: unknown[]) => {
      const loader = args[3] as () => Promise<{ displayName: string }>;
      expect(await loader()).toEqual({ displayName: "Test Analyst" });
      state.user = { fullName: null, username: "analyst" };
      expect(await loader()).toEqual({ displayName: "analyst" });
      state.user = null;
      expect(await loader()).toEqual({ displayName: "" });
      return access("viewer");
    };
    expect((await authorizeRequest(request(), "transaction.read")).ok).toBe(true);
  });

  it.each([
    ["viewer", "transaction.create"],
    ["analyst", "case.close"],
    ["lead", "workspace.manage-members"],
  ] as const)("denies a %s the %s permission with 403", async (role, permission) => {
    state.resolve = async () => access(role);
    const { status } = await errorOf(await authorizeRequest(request(), permission));
    expect(status).toBe(403);
  });

  it("allows an admin to manage members", async () => {
    state.resolve = async () => access("admin");
    expect((await authorizeRequest(request(), "workspace.manage-members")).ok).toBe(true);
  });

  it("maps an access error (for example another workspace) to its own status", async () => {
    state.resolve = async () => {
      throw new AccessError(404, "Workspace not found.");
    };
    const { status, body } = await errorOf(await authorizeRequest(request(undefined, { [WORKSPACE_HEADER]: WORKSPACE }), "transaction.read"));
    expect(status).toBe(404);
    expect(body.error).toBe("Workspace not found.");
  });

  it("returns 503 when the database is not configured", async () => {
    state.resolve = async () => {
      throw new DatabaseUnavailableError();
    };
    const { status, body } = await errorOf(await authorizeRequest(request(), "transaction.read"));
    expect(status).toBe(503);
    expect(body.error).toBe("The workspace service is unavailable.");
  });

  it("hides unexpected errors behind a generic 503 and logs only the error name", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.resolve = async () => {
      throw new TypeError("connection string postgres://secret@host/db");
    };
    const { status, body } = await errorOf(await authorizeRequest(request(), "transaction.read"));
    expect(status).toBe(503);
    expect(body.error).toBe("The workspace service is unavailable. Retry shortly.");
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toContain("TypeError");
    expect(String(spy.mock.calls[0][0])).not.toContain("secret");
    spy.mockRestore();
  });
});

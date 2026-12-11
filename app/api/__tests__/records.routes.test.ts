// @vitest-environment node
/**
 * Records APIs end to end: real route handlers, real repository code, a real
 * Postgres (PGlite) acting as the least-privilege runtime role. Only the Clerk
 * session is replaced by a test identity; workspace and role resolution are real.
 */
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission, Role } from "@/lib/domain/contracts";
import type { Database } from "@/lib/server/db/database";

const state = vi.hoisted(() => ({
  db: null as unknown as Database,
  subject: "",
  workspace: null as string | null,
  /** false = the server has no deployed model. */
  modelDeployed: true,
}));

vi.mock("server-only", () => ({}));
// The UNTRAINED test-fixture bundle stands in for a deployed model (same integrity checks).
vi.mock("@/lib/server/ml/modelRegistry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/ml/modelRegistry")>();
  const { deployedTestModel } = await import("@/lib/server/ml/__tests__/deployedTestModel");
  const model = deployedTestModel(actual.verifyBundle);
  return {
    ...actual,
    loadActiveModel: async () => (state.modelDeployed ? { ok: true as const, model } : { ok: false as const, reason: "No trained model is deployed on this server." }),
  };
});
vi.mock("@/lib/server/db/neon", () => ({ getDatabase: () => state.db }));
vi.mock("@/lib/server/auth/requestAccess", async () => {
  const { resolveAccess, requirePermission, AccessError } = await import("@/lib/server/auth/access");
  return {
    authorizeRequest: async (request: Request, permission: Permission) => {
      if (!state.subject) return { ok: false, response: Response.json({ error: "Sign in required." }, { status: 401 }) };
      try {
        const requested = state.workspace ?? request.headers.get("x-layernet-workspace");
        const access = await resolveAccess(state.db, { issuer: "https://issuer.example.test", subject: state.subject }, requested, async () => ({ displayName: state.subject }));
        requirePermission(access, permission);
        return { ok: true, principal: { userKey: access.user.id, workspaceKey: access.workspace.id, role: access.role, access } };
      } catch (error) {
        if (error instanceof AccessError) return { ok: false, response: Response.json({ error: error.message }, { status: error.status }) };
        throw error;
      }
    },
  };
});

const { createMigratedTestDatabase } = await import("@/lib/server/db/__tests__/testDatabase");
const { grantMembership } = await import("@/lib/server/db/repository");
const { resolveAccess } = await import("@/lib/server/auth/access");
const transactions = await import("../transactions/route");
const transactionById = await import("../transactions/[id]/route");
const cases = await import("../cases/route");
const caseById = await import("../cases/[id]/route");
const caseEvents = await import("../cases/[id]/events/route");
const legacyImport = await import("../imports/legacy/route");
const workspace = await import("../workspace/route");
const workspaces = await import("../workspaces/route");

let pg: PGlite;
beforeAll(async () => {
  const created = await createMigratedTestDatabase();
  pg = created.pg;
  state.db = created.db;
  await state.db.exec("SET ROLE layernet_app");
});
afterAll(async () => {
  await pg.close();
});
beforeEach(() => {
  state.modelDeployed = true;
  // Test-only key so account references are stored (pseudonymized) and the model can use history.
  vi.stubEnv("LAYERNET_PSEUDONYM_KEY", "test-only-pseudonym-key-0123456789abcdef");
  state.subject = `user-${randomUUID()}`;
  state.workspace = null;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});afterEach(() => {
  vi.unstubAllEnvs();
});


const ORIGIN = "http://localhost:3000";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, host: "localhost:3000", ...headers },
    body: JSON.stringify(body),
  });
const get = (path: string) => new Request(`${ORIGIN}${path}`, { headers: { host: "localhost:3000" } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const tx = (overrides: Record<string, unknown> = {}) => ({
  sourceTransactionId: `TX-${randomUUID()}`,
  eventTime: "2026-11-28T02:00:00Z",
  amount: 950.25,
  currency: "USD",
  type: "Purchase",
  channel: "Web",
  accountRef: "ACC-ROUTES-1",
  ...overrides,
});

async function createTransaction(body = tx()) {
  const response = await transactions.POST(post("/api/transactions", body));
  expect(response.status).toBe(201);
  return (await response.json()) as { fact: { id: string }; assessment: { score: number; assessor: { kind: string; modelVersion?: string } } | null; model: { status: string } };
}

/** Puts the current user into `owner`'s workspace with a given role. */
async function joinAs(ownerSubject: string, role: Role) {
  const issuer = "https://issuer.example.test";
  const owner = await resolveAccess(state.db, { issuer, subject: ownerSubject }, null);
  const me = await resolveAccess(state.db, { issuer, subject: state.subject }, null, async () => ({ displayName: "Member" }));
  await grantMembership(state.db, { workspaceId: owner.workspace.id, userId: me.user.id, role, grantedBy: owner.user.id });
  state.workspace = owner.workspace.id;
}

describe("transactions API", () => {
  it("records a transaction, scores it on the server, and reads it back", async () => {
    const created = await createTransaction();
    const list = await (await transactions.GET(get("/api/transactions"))).json();
    expect(list.items).toHaveLength(1);
    expect(created.model).toMatchObject({ status: "scored" });
    expect(created.assessment?.assessor).toMatchObject({ kind: "model", modelVersion: "test-fixture-untrained-v1" });
    expect(list.items[0].latestPrimaryAssessment.score).toBe(created.assessment?.score);
    expect(list.items[0].latestPrimaryAssessment.explanation.contributions.length).toBeGreaterThan(0);

    const one = await transactionById.GET(get(`/api/transactions/${created.fact.id}`), ctx(created.fact.id));
    expect(one.status).toBe(200);
    expect((await one.json()).assessments).toHaveLength(1);
  });

  it("returns 409 for a repeated source id and keeps the original", async () => {
    const body = tx();
    const first = await createTransaction(body);
    const again = await transactions.POST(post("/api/transactions", { ...body, amount: 1 }));
    expect(again.status).toBe(409);
    expect((await again.json()).existingId).toBe(first.fact.id);
  });

  it("returns 422 naming fields, never echoing values, for invalid input", async () => {
    const response = await transactions.POST(post("/api/transactions", tx({ currency: "dollars", riskScore: 1 })));
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.issues.map((i: { path: string }) => i.path).sort()).toEqual(["", "currency"]);
    expect(JSON.stringify(body)).not.toContain("dollars");
  });

  it("rejects a cross-origin write before doing anything", async () => {
    const response = await transactions.POST(post("/api/transactions", tx(), { origin: "https://evil.example" }));
    expect(response.status).toBe(403);
  });

  it("requires a session", async () => {
    state.subject = "";
    expect((await transactions.GET(get("/api/transactions"))).status).toBe(401);
  });

  it("isolates workspaces: another user's transaction is 404 and absent from their list", async () => {
    const created = await createTransaction();
    state.subject = `user-${randomUUID()}`;
    expect((await transactionById.GET(get(`/api/transactions/${created.fact.id}`), ctx(created.fact.id))).status).toBe(404);
    expect((await (await transactions.GET(get("/api/transactions"))).json()).items).toEqual([]);
  });

  it("scores later transactions against the account's earlier ones and stores the history evidence", async () => {
    await createTransaction(tx({ eventTime: "2026-11-28T01:00:00Z", amount: 12 }));
    const second = await transactions.POST(post("/api/transactions", tx({ eventTime: "2026-11-28T02:00:00Z" })));
    const body = await second.json();
    expect(body.assessment.explanation).toMatchObject({ historyAvailable: 1, historyUsed: 1 });
    expect(body.assessment.explanation.history).toHaveLength(1);
  });

  it("records an ineligible transaction without a score and says why", async () => {
    const response = await transactions.POST(post("/api/transactions", tx({ currency: "PKR" })));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.assessment).toBeNull();
    expect(body.model.status).toBe("unavailable");
    expect(body.model.reasons.join(" ")).toContain("USD");
    const list = await (await transactions.GET(get("/api/transactions"))).json();
    expect(list.items[0]).toMatchObject({ latestPrimaryAssessment: null, modelStatus: { status: "unavailable" } });
  });

  it("never falls back to rules when no model is deployed", async () => {
    state.modelDeployed = false;
    const body = await (await transactions.POST(post("/api/transactions", tx()))).json();
    expect(body.assessment).toBeNull();
    expect(body.model).toMatchObject({ status: "unavailable", reasons: ["No trained model is deployed on this server."] });
  });

  it("lets a viewer read but not record", async () => {
    const owner = state.subject;
    await createTransaction();
    state.subject = `viewer-${randomUUID()}`;
    await joinAs(owner, "viewer");
    expect((await (await transactions.GET(get("/api/transactions"))).json()).items).toHaveLength(1);
    expect((await transactions.POST(post("/api/transactions", tx()))).status).toBe(403);
  });
});

describe("cases API", () => {
  it("opens, comments, and lets an admin close; history is returned in order", async () => {
    const { fact } = await createTransaction();
    const opened = await cases.POST(post("/api/cases", { title: "Night withdrawals", transactionIds: [fact.id] }));
    expect(opened.status).toBe(201);
    const { case: c } = await opened.json();

    const commented = await caseEvents.POST(post(`/api/cases/${c.id}/events`, { kind: "comment", body: "Calling the customer." }), ctx(c.id));
    expect(commented.status).toBe(200);
    const closed = await caseEvents.POST(
      post(`/api/cases/${c.id}/events`, { kind: "close", disposition: "not_fraud", rationale: "Customer confirmed." }),
      ctx(c.id),
    );
    expect(closed.status).toBe(200);
    const detail = await (await caseById.GET(get(`/api/cases/${c.id}`), ctx(c.id))).json();
    expect(detail.case).toMatchObject({ status: "closed", disposition: "not_fraud" });
    expect(detail.events.map((e: { type: string }) => e.type)).toEqual(["case_opened", "transaction_linked", "comment_added", "case_closed"]);
    expect((await (await cases.GET(get("/api/cases?status=closed"))).json()).items).toHaveLength(1);
  });

  it("stops an analyst from closing or reopening, but allows comments and review", async () => {
    const owner = state.subject;
    const { fact } = await createTransaction();
    const { case: c } = await (await cases.POST(post("/api/cases", { title: "t", transactionIds: [fact.id] }))).json();

    state.subject = `analyst-${randomUUID()}`;
    await joinAs(owner, "analyst");
    const change = (body: unknown) => caseEvents.POST(post(`/api/cases/${c.id}/events`, body), ctx(c.id));
    expect((await change({ kind: "status", to: "in_review" })).status).toBe(200);
    expect((await change({ kind: "close", disposition: "confirmed_fraud", rationale: "x" })).status).toBe(403);
    expect((await change({ kind: "assign", assigneeUserId: null })).status).toBe(403);

    state.subject = owner;
    state.workspace = null;
    expect((await change({ kind: "close", disposition: "inconclusive", rationale: "Not enough evidence." })).status).toBe(200);
    state.subject = `analyst-${randomUUID()}`;
    await joinAs(owner, "analyst");
    expect((await change({ kind: "status", to: "in_review" })).status).toBe(403); // reopen is a lead decision
  });

  it("reports invalid transitions as 409 and unknown or foreign cases as 404", async () => {
    const { fact } = await createTransaction();
    const { case: c } = await (await cases.POST(post("/api/cases", { title: "t", transactionIds: [fact.id] }))).json();
    expect((await caseEvents.POST(post(`/api/cases/${c.id}/events`, { kind: "status", to: "open" }), ctx(c.id))).status).toBe(409);
    expect((await caseById.GET(get("/api/cases/not-a-uuid"), ctx("not-a-uuid"))).status).toBe(404);

    state.subject = `user-${randomUUID()}`;
    expect((await caseById.GET(get(`/api/cases/${c.id}`), ctx(c.id))).status).toBe(404);
    expect((await cases.POST(post("/api/cases", { title: "steal", transactionIds: [fact.id] }))).status).toBe(422);
  });
});

describe("workspace API", () => {
  it("names the caller, their role and permissions, and the members of the current workspace only", async () => {
    const owner = state.subject;
    const ownerView = await (await workspace.GET(get("/api/workspace"))).json();
    expect(ownerView.me).toMatchObject({ displayName: owner, role: "admin" });
    expect(ownerView.me.permissions).toContain("case.close");
    expect(ownerView.members).toEqual([{ userId: ownerView.me.userId, displayName: owner, role: "admin", disabled: false }]);

    state.subject = `viewer-${randomUUID()}`;
    await joinAs(owner, "viewer");
    const response = await workspace.GET(get("/api/workspace"));
    expect(response.status).toBe(200);
    const viewerView = await response.json();
    expect(viewerView.workspace.id).toBe(ownerView.workspace.id);
    expect(viewerView.me.role).toBe("viewer");
    expect(viewerView.me.permissions).toEqual(["transaction.read", "assessment.read", "case.read"]);
    expect(viewerView.members.map((m: { role: string }) => m.role).sort()).toEqual(["admin", "viewer"]);
    // Only what the app shows: no identity-provider issuer or subject.
    expect(JSON.stringify(viewerView)).not.toContain("issuer.example.test");

    state.subject = `stranger-${randomUUID()}`;
    state.workspace = null;
    const stranger = await (await workspace.GET(get("/api/workspace"))).json();
    expect(stranger.workspace.id).not.toBe(ownerView.workspace.id);
    expect(stranger.members).toHaveLength(1);
  });

  it("requires a session", async () => {
    state.subject = "";
    expect((await workspace.GET(get("/api/workspace"))).status).toBe(401);
  });
});

describe("workspaces API (switcher)", () => {
  type Listed = { defaultWorkspaceId: string; workspaces: Array<{ id: string; name: string; role: string }> };

  it("lists only the caller's own workspaces, with their role in each", async () => {
    const owner = state.subject;
    const ownerList = (await (await workspaces.GET(get("/api/workspaces"))).json()) as Listed;
    expect(ownerList.workspaces).toHaveLength(1);
    expect(ownerList.workspaces[0]).toMatchObject({ id: ownerList.defaultWorkspaceId, role: "admin" });

    state.subject = `member-${randomUUID()}`;
    const ownDefault = ((await (await workspaces.GET(get("/api/workspaces"))).json()) as Listed).defaultWorkspaceId;
    await joinAs(owner, "analyst");
    state.workspace = null;
    const response = await workspaces.GET(get("/api/workspaces"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const memberList = (await response.json()) as Listed;
    // The oldest membership stays the default; the joined workspace is listed after it.
    expect(memberList.defaultWorkspaceId).toBe(ownDefault);
    expect(memberList.workspaces.map(({ id, role }) => ({ id, role }))).toEqual([
      { id: ownDefault, role: "admin" },
      { id: ownerList.defaultWorkspaceId, role: "analyst" },
    ]);
    expect(Object.keys(memberList.workspaces[0]).sort()).toEqual(["id", "name", "role"]);
    expect(JSON.stringify(memberList)).not.toContain("issuer.example.test");

    state.subject = `stranger-${randomUUID()}`;
    const strangerList = (await (await workspaces.GET(get("/api/workspaces"))).json()) as Listed;
    expect(strangerList.workspaces.map((entry) => entry.id)).not.toContain(ownerList.defaultWorkspaceId);
    expect(strangerList.workspaces).toHaveLength(1);
  });

  it("still lists the caller's workspaces when the requested one is not theirs", async () => {
    const outsiderWorkspace = ((await (await workspaces.GET(get("/api/workspaces"))).json()) as Listed).defaultWorkspaceId;
    state.subject = `other-${randomUUID()}`;
    const request = new Request(`${ORIGIN}/api/workspaces`, { headers: { host: "localhost:3000", "x-layernet-workspace": outsiderWorkspace } });
    // The same header on any other route is refused: the workspace is not theirs.
    expect((await workspace.GET(new Request(request.url, { headers: request.headers }))).status).toBe(404);
    const response = await workspaces.GET(request);
    expect(response.status).toBe(200);
    expect(((await response.json()) as Listed).workspaces.map((entry) => entry.id)).not.toContain(outsiderWorkspace);
  });

  it("requires a session", async () => {
    state.subject = "";
    expect((await workspaces.GET(get("/api/workspaces"))).status).toBe(401);
  });
});

describe("legacy import API", () => {
  const localRecord = () => ({
    transactionId: `LOCAL-${randomUUID()}`, amount: 40, type: "Purchase", timestamp: "2026-11-01T10:00:00.000Z",
    riskScore: 12, risk: "Low", status: "Cleared",
  });

  it("imports a confirmed batch for an admin and lists it with the legacy score", async () => {
    const record = localRecord();
    const response = await legacyImport.POST(post("/api/imports/legacy", { records: [record] }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ received: 1, imported: 1 });
    const list = await (await transactions.GET(get("/api/transactions"))).json();
    expect(list.items[0]).toMatchObject({ fact: { sourceTransactionId: record.transactionId, currency: null }, latestPrimaryAssessment: { score: 12, legacyImport: true } });
  });

  it("is admin-only, origin-checked, and rejects malformed bodies", async () => {
    const owner = state.subject;
    await createTransaction();
    state.subject = `analyst-${randomUUID()}`;
    await joinAs(owner, "analyst");
    expect((await legacyImport.POST(post("/api/imports/legacy", { records: [localRecord()] }))).status).toBe(403);

    state.subject = owner;
    state.workspace = null;
    expect((await legacyImport.POST(post("/api/imports/legacy", { records: [localRecord()] }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await legacyImport.POST(post("/api/imports/legacy", { records: "all" }))).status).toBe(422);
  });
});

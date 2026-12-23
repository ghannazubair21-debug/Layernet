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
const upload = await import("../transactions/upload/route");
const reviewQueue = await import("../review-queue/route");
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

describe("scores saved by the retired rules baseline before migration 0005", () => {
  /** Migration 0005 refuses such rows today, so its check is lifted for the insert and put back, NOT VALID, as in Production. */
  async function oldRulesScore(factId: string, decision: "Clear" | "Review" | "Block", score: number) {
    await state.db.exec("RESET ROLE");
    await state.db.exec("ALTER TABLE risk_assessments DROP CONSTRAINT risk_assessments_no_new_rules");
    await state.db.query(
      `INSERT INTO risk_assessments (id, workspace_id, transaction_id, assessor_kind, assessor, mode, feature_schema_version,
         input_sha256, score, score_min, score_max, score_semantics, threshold, decision, factors, limitations, assessed_at, recorded_at, legacy_import)
       SELECT $1, workspace_id, id, 'rules', '{"kind":"rules","name":"LayerNet rules baseline","version":"v1.1"}', 'primary', 'rules-features-v1',
         $2, $3, 0, 100, 'uncalibrated-heuristic', 60, $4, '["High amount"]', '["Not a fraud probability."]',
         '2026-11-28T20:20:27Z', '2026-11-28T20:20:27Z', false
       FROM transaction_facts WHERE id = $5`,
      [randomUUID(), "a".repeat(64), score, decision, factId],
    );
    await state.db.exec("ALTER TABLE risk_assessments ADD CONSTRAINT risk_assessments_no_new_rules CHECK (assessor_kind <> 'rules' OR legacy_import) NOT VALID");
    await state.db.exec("SET ROLE layernet_app");
  }

  it("stay readable in the list, the record, the review queue and a case, next to model scores", async () => {
    const scored = await createTransaction();
    const old = await createTransaction(tx({ currency: "PKR" })); // no model score, so the old one is its latest
    await oldRulesScore(old.fact.id, "Block", 88);

    const list = await transactions.GET(get("/api/transactions"));
    expect(list.status).toBe(200);
    const items = (await list.json()).items as Array<{ fact: { id: string }; latestPrimaryAssessment: Record<string, unknown> }>;
    expect(items).toHaveLength(2);
    expect(items.find((item) => item.fact.id === old.fact.id)?.latestPrimaryAssessment)
      .toMatchObject({ assessor: { kind: "rules" }, score: 88, decision: "Block", legacyImport: false, explanation: null });
    expect(items.find((item) => item.fact.id === scored.fact.id)?.latestPrimaryAssessment).toMatchObject({ assessor: { kind: "model" } });

    expect((await transactionById.GET(get(`/api/transactions/${old.fact.id}`), ctx(old.fact.id))).status).toBe(200);
    const queue = await reviewQueue.GET(get("/api/review-queue"));
    expect(queue.status).toBe(200);
    expect((await queue.json()).items.map((item: { fact: { id: string } }) => item.fact.id)).toContain(old.fact.id);

    const opened = await cases.POST(post("/api/cases", { title: "Old score", transactionIds: [old.fact.id] }));
    expect(opened.status).toBe(201);
    const caseId = (await opened.json()).case.id;
    expect((await caseById.GET(get(`/api/cases/${caseId}`), ctx(caseId))).status).toBe(200);
  });
});

describe("list size", () => {
  it("lists only the earlier transactions a screen shows, and keeps the full evidence on the record", async () => {
    const accountRef = `ACC-${randomUUID()}`;
    const rows = Array.from({ length: 9 }, (_, i) => tx({ accountRef, amount: 10 + i * 40, eventTime: `2026-11-2${i}T10:00:00Z` }));
    expect((await upload.POST(post("/api/transactions/upload", { records: rows }))).status).toBe(201);
    const items = (await (await transactions.GET(get("/api/transactions"))).json()).items as Array<{ fact: { id: string }; latestPrimaryAssessment: { score: number; explanation: { historyUsed: number; history: Array<{ occlusionEffect: number }> } } }>;
    const last = items[0]; // newest first, so all eight others are its history
    expect(last.latestPrimaryAssessment.explanation.historyUsed).toBe(8);
    expect(last.latestPrimaryAssessment.explanation.history).toHaveLength(5);

    const full = (await (await transactionById.GET(get(`/api/transactions/${last.fact.id}`), ctx(last.fact.id))).json()).assessments[0];
    expect(full.score).toBe(last.latestPrimaryAssessment.score);
    expect(full.explanation.history).toHaveLength(8);
    const effects = (history: Array<{ occlusionEffect: number }>) => history.map((h) => Math.abs(h.occlusionEffect)).sort((a, b) => b - a);
    expect(effects(last.latestPrimaryAssessment.explanation.history)).toEqual(effects(full.explanation.history).slice(0, 5));
  });
});

describe("CSV upload and review queue", () => {
  const uploadRows = (records: unknown) => upload.POST(post("/api/transactions/upload", { records }));
  const queueIds = async () => {
    const response = await reviewQueue.GET(get("/api/review-queue"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { total: number; items: Array<{ fact: { sourceTransactionId: string } }> };
    return { total: body.total, ids: body.items.map((item) => item.fact.sourceTransactionId) };
  };
  /** Signs in (which creates the user's own workspace) and returns that access. */
  const access = async () => resolveAccess(state.db, { issuer: "https://issuer.example.test", subject: state.subject }, null, async () => ({ displayName: state.subject }));
  /** Stores a transaction with a chosen decision, so the queue does not depend on what the untrained test model says. */
  async function decided(decision: "Clear" | "Review" | "Block", score: number, recordedAt = "2026-11-29T12:00:00.000Z", existing?: { id: string; source: string }) {
    const { workspace: ws } = await access();
    const created = existing ?? await (async () => {
      const body = tx({ currency: "PKR" }); // the model cannot score it, so the row below is its only assessment
      return { id: (await createTransaction(body)).fact.id, source: body.sourceTransactionId };
    })();
    const { appendRiskAssessment } = await import("@/lib/server/db/repository");
    const { buildModelAssessment } = await import("@/lib/server/ml/modelAssessment");
    const { loadTestModel } = await import("@/lib/server/ml/__tests__/testModel");
    const loaded = loadTestModel();
    if (!loaded.ok) throw new Error(loaded.reason);
    const event = { time: "2026-11-28T02:00:00.000Z", amount: 10, channel: "web" as const };
    const { assessment } = buildModelAssessment(loaded.model, { id: created.id, workspaceId: ws.id } as never, event, [], { historyAvailable: 0, historyExcluded: [] }, new Date(recordedAt));
    await appendRiskAssessment(state.db, { ...assessment, decision, score });
    return created;
  }

  it("scores eligible rows with the model, oldest first, and gives every other row no score and its reason", async () => {
    const accountRef = `ACC-${randomUUID()}`;
    const older = tx({ accountRef, eventTime: "2026-11-20T10:00:00Z" });
    const newer = tx({ accountRef, eventTime: "2026-11-21T10:00:00Z", channel: "POS" });
    const rupees = tx({ accountRef, currency: "PKR" });
    const nobody = tx({ accountRef: undefined });
    const refund = tx({ accountRef, type: "Refund" });
    const mobile = tx({ accountRef, channel: "Mobile" });
    const response = await uploadRows([newer, rupees, older, nobody, refund, mobile]);
    expect(response.status).toBe(201);
    const { results, uploadBatchId } = await response.json();
    expect(results.map((r: { index: number; status: string }) => [r.index, r.status])).toEqual([
      [0, "scored"], [1, "unscored"], [2, "scored"], [3, "unscored"], [4, "unscored"], [5, "unscored"],
    ]);
    expect(results[1].reasons.join()).toMatch(/PKR is not converted/);
    expect(results[3].reasons.join()).toMatch(/account reference/);
    expect(results[4].reasons.join()).toMatch(/no Refund transactions/);
    expect(results[5].reasons.join()).toMatch(/no Mobile channel/);

    const { workspace: ws, user } = await access();
    const stored = await state.db.query(
      `SELECT f.id, f.provenance, f.account_ref, a.assessor_kind, a.explanation FROM transaction_facts f
       LEFT JOIN risk_assessments a ON a.transaction_id = f.id WHERE f.workspace_id = $1`, [ws.id]);
    expect(stored.rows).toHaveLength(6);
    expect(stored.rows.filter((row) => row.assessor_kind === "model")).toHaveLength(2);
    expect(stored.rows.every((row) => (row.provenance as { kind: string }).kind === "csv-upload")).toBe(true);
    expect(stored.rows[0].provenance).toEqual({ kind: "csv-upload", uploadedBy: user.id, uploadBatchId });
    expect(JSON.stringify(stored.rows)).not.toContain(accountRef);
    const newerRow = stored.rows.find((row) => row.id === results[0].transactionId);
    expect((newerRow?.explanation as { history: Array<{ sourceTransactionId: string }> }).history.map((h) => h.sourceTransactionId)).toEqual([older.sourceTransactionId]);
  });

  it("gives the same score as entering the same transactions one by one", async () => {
    const rows = [1, 2, 3].map((day) => tx({ accountRef: "ACC-SAME", eventTime: `2026-11-0${day}T10:00:00Z`, amount: day * 111 }));
    const { results } = await (await uploadRows(rows)).json();
    state.subject = `user-${randomUUID()}`;
    const single: number[] = [];
    for (const row of rows) single.push((await createTransaction(row)).assessment!.score);
    expect(results.map((r: { score: number }) => r.score)).toEqual(single);
  });

  it("skips saved ids, rejects bad rows, refuses client scores, and writes one audit event without raw data", async () => {
    const saved = tx();
    await createTransaction(saved);
    const twice = tx();
    const response = await uploadRows([
      saved, twice, twice, tx({ amount: -1 }), tx({ currency: "" }), tx({ riskScore: 0.99 }), tx({ amount: 1e17 }), tx({ provenance: { kind: "api-ingest" } }), "text",
    ]);
    const { results } = await response.json();
    expect(results.map((r: { status: string }) => r.status)).toEqual([
      "duplicate", "scored", "duplicate", "rejected", "rejected", "rejected", "rejected", "rejected", "rejected",
    ]);
    const { workspace: ws } = await access();
    const audit = await state.db.query("SELECT * FROM audit_events WHERE workspace_id = $1 AND target_type = 'upload_batch'", [ws.id]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      action: "data.imported",
      details: { source: "csv-upload", received: 9, scored: 1, unscored: 0, duplicates: 2, rejected: 6, referencesDropped: 0 },
    });
    expect(JSON.stringify(audit.rows)).not.toContain("ACC-ROUTES-1");
  });

  it("saves rows without a score when no model is deployed or accounts cannot be coded", async () => {
    state.modelDeployed = false;
    expect((await (await uploadRows([tx()])).json()).results[0]).toMatchObject({ status: "unscored", reasons: ["No trained model is deployed on this server."] });
    state.modelDeployed = true;
    vi.stubEnv("LAYERNET_PSEUDONYM_KEY", "");
    const body = await (await uploadRows([tx()])).json();
    expect(body).toMatchObject({ referencesDropped: 1, results: [{ status: "unscored" }] });
  });

  it("refuses unusable requests, other sites, signed-out users and viewers, and saves nothing", async () => {
    for (const records of [undefined, [], "x", Array.from({ length: 26 }, () => tx())]) expect((await uploadRows(records)).status).toBe(422);
    expect((await upload.POST(post("/api/transactions/upload", { records: [tx()] }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await upload.POST(post("/api/transactions/upload", { records: [tx({ location: "x".repeat(200_000) })] }))).status).toBe(413);

    const owner = await access();
    const ownerSubject = state.subject;
    state.subject = `viewer-${randomUUID()}`;
    const viewer = await access();
    await grantMembership(state.db, { workspaceId: owner.workspace.id, userId: viewer.user.id, role: "viewer", grantedBy: owner.user.id });
    state.workspace = owner.workspace.id;
    expect((await uploadRows([tx()])).status).toBe(403);
    expect((await reviewQueue.GET(get("/api/review-queue"))).status).toBe(200);
    state.subject = "";
    expect((await uploadRows([tx()])).status).toBe(401);
    expect((await reviewQueue.GET(get("/api/review-queue"))).status).toBe(401);
    state.subject = ownerSubject;
    const count = await state.db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE workspace_id = $1", [owner.workspace.id]);
    expect(count.rows[0].n).toBe(0);
  });

  it("lists Block before Review by score, leaves out Clear and unscored, and follows the latest decision", async () => {
    await createTransaction(tx({ currency: "PKR" }));
    await decided("Clear", 0.1);
    const review = await decided("Review", 0.6);
    const lowBlock = await decided("Block", 0.7);
    const highBlock = await decided("Block", 0.95);
    const cleared = await decided("Block", 0.99);
    await decided("Clear", 0.2, "2026-11-29T13:00:00.000Z", cleared);
    expect(await queueIds()).toEqual({ total: 3, ids: [highBlock.source, lowBlock.source, review.source] });
  });

  it("drops a transaction once it is in a case, returns it when unlinked, and never shows another workspace's", async () => {
    const first = await decided("Block", 0.9);
    const second = await decided("Block", 0.8);
    const opened = await cases.POST(post("/api/cases", { title: "Check", transactionIds: [first.id, second.id] }));
    expect(opened.status).toBe(201);
    const caseId = ((await opened.json()) as { case: { id: string } }).case.id;
    expect(await queueIds()).toEqual({ total: 0, ids: [] });
    const unlinked = await caseEvents.POST(post(`/api/cases/${caseId}/events`, { kind: "unlink", transactionId: second.id, reason: "Mistake" }), ctx(caseId));
    expect(unlinked.status).toBeLessThan(300);
    expect((await queueIds()).ids).toEqual([second.source]);
    state.subject = `other-${randomUUID()}`;
    expect(await queueIds()).toEqual({ total: 0, ids: [] });
  });
});

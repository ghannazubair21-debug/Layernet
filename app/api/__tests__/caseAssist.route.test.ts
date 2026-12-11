// @vitest-environment node
/**
 * Case assistant (Phase 4, D7) end to end: real route, real repository and
 * limits, a real Postgres (PGlite) as the least-privilege runtime role. Only
 * the Clerk session and the Gemini call are replaced.
 */
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission, Role } from "@/lib/domain/contracts";
import { DatabaseUnavailableError, type Database } from "@/lib/server/db/database";

const state = vi.hoisted(() => ({
  db: null as unknown as Database,
  subject: "",
  workspace: null as string | null,
  failEventInsert: false,
  streamCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));
// The UNTRAINED test-fixture bundle stands in for a deployed model.
vi.mock("@/lib/server/ml/modelRegistry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/ml/modelRegistry")>();
  const { deployedTestModel } = await import("@/lib/server/ml/__tests__/deployedTestModel");
  const model = deployedTestModel(actual.verifyBundle);
  return { ...actual, loadActiveModel: async () => ({ ok: true as const, model }) };
});
vi.mock("@/lib/server/db/neon", () => ({
  // Can make only the case_events insert fail, to prove nothing is sent unless sharing was recorded.
  getDatabase: () => ({
    ...state.db,
    transaction: (fn: (tx: Database) => Promise<unknown>) =>
      state.db.transaction((tx) =>
        fn({
          ...tx,
          query: (text: string, params?: readonly unknown[]) => {
            if (state.failEventInsert && text.includes("INSERT INTO case_events")) throw new DatabaseUnavailableError("simulated");
            return tx.query(text, params);
          },
        } as Database),
      ),
  }),
}));
vi.mock("@/lib/server/auth/requestAccess", async () => {
  const { resolveAccess, requirePermission, AccessError } = await import("@/lib/server/auth/access");
  return {
    authorizeRequest: async (_request: Request, permission: Permission) => {
      if (!state.subject) return { ok: false, response: Response.json({ error: "Sign in required." }, { status: 401 }) };
      try {
        const access = await resolveAccess(state.db, { issuer: "https://issuer.example.test", subject: state.subject }, state.workspace, async () => ({ displayName: state.subject }));
        requirePermission(access, permission);
        return { ok: true, principal: { userKey: access.user.id, workspaceKey: access.workspace.id, role: access.role, access } };
      } catch (error) {
        if (error instanceof AccessError) return { ok: false, response: Response.json({ error: error.message }, { status: error.status }) };
        throw error;
      }
    },
  };
});
vi.mock("@ai-sdk/google", () => ({ google: vi.fn(() => "test-model") }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  consumeStream: vi.fn(),
  convertToModelMessages: vi.fn(async (messages: unknown) => messages),
  streamText: vi.fn((options: Record<string, unknown>) => {
    state.streamCalls.push(options);
    return { stream: new ReadableStream() };
  }),
  toUIMessageStream: vi.fn(() => new ReadableStream({
    start(controller) {
      controller.enqueue({ type: "start" });
      controller.enqueue({ type: "text-delta", id: "t", delta: "REPLY-MARKER suggestion" });
      controller.enqueue({ type: "finish", finishReason: "stop" });
      controller.close();
    },
  })),
  // Drain the combined stream so the slot and shared lease are released.
  createUIMessageStreamResponse: vi.fn(({ stream }: { stream: ReadableStream }) => new Response(stream.pipeThrough(new TransformStream({ transform: (chunk, c) => c.enqueue(new TextEncoder().encode(JSON.stringify(chunk))) })))),
}));

const { createMigratedTestDatabase } = await import("@/lib/server/db/__tests__/testDatabase");
const { grantMembership } = await import("@/lib/server/db/repository");
const { resolveAccess } = await import("@/lib/server/auth/access");
const transactions = await import("../transactions/route");
const cases = await import("../cases/route");
const caseEvents = await import("../cases/[id]/events/route");
const assist = await import("../cases/[id]/assist/route");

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
  state.subject = `user-${randomUUID()}`;
  state.workspace = null;
  state.failEventInsert = false;
  state.streamCalls.length = 0;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
  process.env.LAYERNET_PSEUDONYM_KEY = "p".repeat(40);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const ORIGIN = "http://localhost:3000";
const post = (path: string, body: unknown) =>
  new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, host: "localhost:3000" },
    body: JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const PROMPT = "PROMPT-MARKER what should I verify first?";
const ask = (caseId: string, transactionIds: string[]) =>
  assist.POST(post(`/api/cases/${caseId}/assist`, { transactionIds, messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: PROMPT }] }] }), ctx(caseId));

async function createTransaction(overrides: Record<string, unknown> = {}) {
  const response = await transactions.POST(post("/api/transactions", {
    sourceTransactionId: `TX-${randomUUID()}`, eventTime: "2026-11-28T02:00:00Z", amount: 950.25, currency: "USD",
    type: "Purchase", channel: "Web", location: "Karachi", accountRef: "ACC-RAW-SECRET", deviceRef: "DEV-RAW-SECRET", ...overrides,
  }));
  expect(response.status).toBe(201);
  return (await response.json()) as { fact: { id: string; sourceTransactionId: string; accountRef: string } };
}

async function openCaseWith(ids: string[]) {
  const response = await cases.POST(post("/api/cases", { title: "CASE-TITLE-MARKER", transactionIds: ids }));
  expect(response.status).toBe(201);
  const { case: c } = (await response.json()) as { case: { id: string } };
  await caseEvents.POST(post(`/api/cases/${c.id}/events`, { kind: "comment", body: "COMMENT-MARKER private note" }), ctx(c.id));
  return c.id;
}

async function joinAs(ownerSubject: string, role: Role) {
  const issuer = "https://issuer.example.test";
  const owner = await resolveAccess(state.db, { issuer, subject: ownerSubject }, null);
  const me = await resolveAccess(state.db, { issuer, subject: state.subject }, null, async () => ({ displayName: "Member" }));
  await grantMembership(state.db, { workspaceId: owner.workspace.id, userId: me.user.id, role, grantedBy: owner.user.id });
  state.workspace = owner.workspace.id;
}

const assistEvents = async (caseId: string) =>
  (await state.db.query("SELECT payload FROM case_events WHERE case_id = $1 AND type = 'ai_assist_used' ORDER BY seq", [caseId])).rows.map((r) => r.payload as Record<string, unknown>);

describe("case assistant", () => {
  it("sends only the chosen records' fields, records the sharing first, and stores no prompt or reply", async () => {
    const a = await createTransaction();
    const b = await createTransaction({ sourceTransactionId: `NOT-SHARED-${randomUUID()}` });
    const caseId = await openCaseWith([a.fact.id, b.fact.id]);
    const before = (await state.db.query("SELECT id, score, decision FROM risk_assessments ORDER BY id")).rows;

    const response = await ask(caseId, [a.fact.id]);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("REPLY-MARKER");

    // What Gemini was given.
    expect(state.streamCalls).toHaveLength(1);
    const call = state.streamCalls[0];
    expect(call).not.toHaveProperty("tools");
    const system = String(call.system);
    expect(system).toContain(a.fact.sourceTransactionId);
    expect(system).toContain("Karachi");
    // The stored model result and its explanation are shared; earlier transactions never by id.
    expect(system).toContain('"scoredBy": "model"');
    expect(system).toContain("uncalibrated-model-score");
    expect(system).toContain("test-fixture-untrained-v1");
    expect(system).toContain('"contributions"');
    expect(system).toContain("never produce, estimate or propose a score");
    for (const absent of [b.fact.sourceTransactionId, "ACC-RAW-SECRET", "DEV-RAW-SECRET", "hmac1:", a.fact.accountRef, "CASE-TITLE-MARKER", "COMMENT-MARKER", a.fact.id]) {
      expect(system).not.toContain(absent);
    }

    // What LayerNet kept: one event naming the shared record, nothing else.
    expect(await assistEvents(caseId)).toEqual([{ provider: "google", modelId: "gemini-2.5-flash", sharedTransactionIds: [a.fact.id] }]);
    const leaked = await state.db.query(`
      SELECT count(*)::int AS n FROM (
        SELECT to_jsonb(t)::text AS doc FROM case_events t UNION ALL
        SELECT to_jsonb(t)::text FROM audit_events t UNION ALL
        SELECT to_jsonb(t)::text FROM investigation_cases t UNION ALL
        SELECT to_jsonb(t)::text FROM transaction_facts t UNION ALL
        SELECT to_jsonb(t)::text FROM risk_assessments t
      ) docs WHERE doc LIKE '%PROMPT-MARKER%' OR doc LIKE '%REPLY-MARKER%'`);
    expect(leaked.rows[0].n).toBe(0);

    // The assistant changed no score.
    expect((await state.db.query("SELECT id, score, decision FROM risk_assessments ORDER BY id")).rows).toEqual(before);

    // The history shows it through the normal case read.
    const detail = await (await (await import("../cases/[id]/route")).GET(new Request(`${ORIGIN}/api/cases/${caseId}`, { headers: { host: "localhost:3000" } }), ctx(caseId))).json();
    expect(detail.events.at(-1)).toMatchObject({ type: "ai_assist_used", sharedTransactionIds: [a.fact.id] });
  });

  it("refuses transactions not linked to the case, and foreign or unknown cases, before anything is sent", async () => {
    const linked = await createTransaction();
    const other = await createTransaction();
    const caseId = await openCaseWith([linked.fact.id]);

    expect((await ask(caseId, [other.fact.id])).status).toBe(422);
    expect((await ask(caseId, [linked.fact.id, linked.fact.id])).status).toBe(422);
    expect((await ask(randomUUID(), [linked.fact.id])).status).toBe(404);
    expect((await ask(caseId, [])).status).toBe(400);

    state.subject = `stranger-${randomUUID()}`;
    expect((await ask(caseId, [linked.fact.id])).status).toBe(404);

    expect(state.streamCalls).toHaveLength(0);
    expect(await assistEvents(caseId)).toEqual([]);
  });

  it("sends nothing if the sharing cannot be recorded", async () => {
    const t = await createTransaction();
    const caseId = await openCaseWith([t.fact.id]);
    state.failEventInsert = true;
    const response = await ask(caseId, [t.fact.id]);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/Nothing was sent/);
    expect(state.streamCalls).toHaveLength(0);
  });

  it("is refused for a viewer, without a key, and across origins, with no event", async () => {
    const owner = state.subject;
    const t = await createTransaction();
    const caseId = await openCaseWith([t.fact.id]);

    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    expect((await ask(caseId, [t.fact.id])).status).toBe(503);
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";

    const crossSite = new Request(`${ORIGIN}/api/cases/${caseId}/assist`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example", host: "localhost:3000" },
      body: JSON.stringify({ transactionIds: [t.fact.id], messages: [] }),
    });
    expect((await assist.POST(crossSite, ctx(caseId))).status).toBe(403);

    state.subject = `viewer-${randomUUID()}`;
    await joinAs(owner, "viewer");
    expect((await ask(caseId, [t.fact.id])).status).toBe(403);

    expect(state.streamCalls).toHaveLength(0);
    expect(await assistEvents(caseId)).toEqual([]);
  });
});

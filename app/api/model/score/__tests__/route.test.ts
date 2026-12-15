import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// White-box tests of the dev-only stateless scoring route. The real model bundle,
// eligibility rules, explanation code and origin guard run; only sign-in is replaced.
vi.mock("server-only", () => ({}));

const auth = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("@/lib/server/auth/requestAccess", () => ({
  authorizeRequest: vi.fn(async () => auth.result),
}));

import { POST } from "@/app/api/model/score/route";
import { authorizeRequest } from "@/lib/server/auth/requestAccess";

const BYPASS = { ok: true, principal: { userKey: "e2e-test-user", workspaceKey: "e2e-test-workspace", role: "analyst", access: null } };

type Body = Record<string, unknown>;
interface ScoreReply {
  error?: string;
  assessment: null | {
    assessorKind: string;
    score: number;
    decision: string;
    explanation: {
      historyAvailable: number;
      historyUsed: number;
      contributions: unknown[];
      history: Array<{ sourceTransactionId: string }>;
      historyExcluded: unknown[];
    };
  };
  unavailable: null | { modelVersion: string | null; reasons: string[] };
}
const tx = (id: string, timestamp: string, extra: Body = {}): Body => ({
  transactionId: id, timestamp, amount: 42.5, currency: "USD", type: "Purchase", channel: "Web", accountId: "ACC-1", ...extra,
});

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1:3000/api/model/score", {
    method: "POST",
    headers: { host: "127.0.0.1:3000", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function scored(reply: ScoreReply) {
  if (reply.assessment === null) throw new Error(`expected a score, got: ${JSON.stringify(reply.unavailable)}`);
  return reply.assessment;
}

function refused(reply: ScoreReply) {
  if (reply.unavailable === null) throw new Error("expected the model to decline");
  return reply.unavailable;
}

async function call(body: unknown, headers?: Record<string, string>) {
  const response = await POST(post(body, headers));
  return { status: response.status, cache: response.headers.get("Cache-Control"), json: (await response.json()) as ScoreReply };
}

beforeEach(() => {
  auth.result = BYPASS;
  vi.mocked(authorizeRequest).mockClear();
});

describe("POST /api/model/score: guards", () => {
  it("rejects a cross-site request before checking sign-in", async () => {
    const { status } = await call({ current: tx("T1", "2020-07-01T10:00:00Z"), history: [] }, { origin: "https://evil.example" });
    expect(status).toBe(403);
    expect(authorizeRequest).not.toHaveBeenCalled();
  });

  it("returns the access check's own denial", async () => {
    auth.result = { ok: false, response: Response.json({ error: "Sign in required." }, { status: 401 }) };
    const { status, json } = await call({ current: tx("T1", "2020-07-01T10:00:00Z"), history: [] });
    expect(status).toBe(401);
    expect(json.error).toBe("Sign in required.");
  });

  it("requires the assessment.create permission", async () => {
    await call({ current: tx("T1", "2020-07-01T10:00:00Z"), history: [] });
    expect(vi.mocked(authorizeRequest).mock.calls[0][1]).toBe("assessment.create");
  });

  it("is hidden (404) from real signed-in sessions, which score on ingest", async () => {
    auth.result = { ok: true, principal: { ...BYPASS.principal, access: { role: "analyst" } } };
    const { status, cache } = await call({ current: tx("T1", "2020-07-01T10:00:00Z"), history: [] });
    expect(status).toBe(404);
    expect(cache).toBe("no-store");
  });

  it("rejects a body over 256 KiB with 413", async () => {
    const { status } = await call({ current: tx("T1", "2020-07-01T10:00:00Z"), history: [], pad: "x".repeat(270 * 1024) });
    expect(status).toBe(413);
  });

  it.each([
    ["malformed JSON", "{not json", 400],
    ["an unknown top-level key", { current: tx("T1", "2020-07-01T10:00:00Z"), history: [], extra: 1 }, 422],
    ["a negative amount", { current: tx("T1", "2020-07-01T10:00:00Z", { amount: -1 }), history: [] }, 422],
    ["a lower-case currency", { current: tx("T1", "2020-07-01T10:00:00Z", { currency: "usd" }), history: [] }, 422],
    ["a timestamp without offset", { current: tx("T1", "2020-07-01T10:00:00"), history: [] }, 422],
    ["an empty transaction id", { current: tx("", "2020-07-01T10:00:00Z"), history: [] }, 422],
    ["more than 1,000 history rows", { current: tx("T1", "2020-07-01T10:00:00Z"), history: Array.from({ length: 1001 }, (_, i) => tx(`H${i}`, "2020-06-01T10:00:00Z")) }, 422],
  ])("rejects %s", async (_label, body, expected) => {
    const { status } = await call(body);
    expect(status).toBe(expected);
  });
});

describe("POST /api/model/score: model input contract", () => {
  it.each([
    ["a PKR amount", { currency: "PKR" }],
    ["a Refund", { type: "Refund" }],
    ["an unsupported channel", { channel: "ATM" }],
  ])("does not score %s and explains why", async (_label, extra) => {
    const { status, json } = await call({ current: tx("T1", "2020-07-01T10:00:00Z", extra), history: [] });
    expect(status).toBe(200);
    expect(json.assessment).toBeNull();
    expect(refused(json).modelVersion).toBeTruthy();
    expect(refused(json).reasons.length).toBeGreaterThan(0);
  });

  it("does not score without an account reference", async () => {
    const { json } = await call({ current: tx("T1", "2020-07-01T10:00:00Z", { accountId: "  " }), history: [] });
    expect(json.assessment).toBeNull();
    expect(refused(json).reasons.join(" ")).toContain("account reference");
  });
});

describe("POST /api/model/score: scoring", () => {
  it("scores an eligible purchase with no history and explains it", async () => {
    const { status, json } = await call({ current: tx("T1", "2020-07-01T10:00:00Z", { channel: "POS" }), history: [] });
    expect(status).toBe(200);
    expect(json.unavailable).toBeNull();
    const a = scored(json);
    expect(a.assessorKind).toBe("model");
    expect(a.score).toBeGreaterThanOrEqual(0);
    expect(a.score).toBeLessThanOrEqual(1);
    expect(["Clear", "Review", "Block"]).toContain(a.decision);
    // The decision must follow from the frozen thresholds stored in the served bundle.
    const { review, block } = JSON.parse(
      readFileSync(join(process.cwd(), "models", "account-transformer", "sparkov-account-transformer-v1", "model.json"), "utf8"),
    ).thresholds as { review: number; block: number };
    expect(a.decision).toBe(a.score >= block ? "Block" : a.score >= review ? "Review" : "Clear");
    expect(a.explanation.historyUsed).toBe(0);
    expect(a.explanation.contributions.length).toBeGreaterThan(0);
  });

  it("uses only earlier, eligible transactions of the same account as history", async () => {
    const current = tx("T9", "2020-07-10T12:00:00Z");
    const history = [
      tx("H1", "2020-07-01T09:00:00Z"),
      tx("H2", "2020-07-05T09:00:00Z", { channel: "POS" }),
      tx("OTHER", "2020-07-04T09:00:00Z", { accountId: "ACC-2" }),
      tx("LATER", "2020-07-11T09:00:00Z"),
      tx("T9", "2020-07-09T09:00:00Z"), // same id as the current transaction
      tx("REFUND", "2020-07-06T09:00:00Z", { type: "Refund" }),
    ];
    const { json } = await call({ current, history });
    const e = scored(json).explanation;
    expect(e.historyAvailable).toBe(3); // H1, H2, REFUND
    expect(e.historyUsed).toBe(2);
    expect(e.history.map((h: { sourceTransactionId: string }) => h.sourceTransactionId).sort()).toEqual(["H1", "H2"]);
    expect(e.historyExcluded).toHaveLength(1);
  });

  it("is deterministic for the same input", async () => {
    const body = { current: tx("T1", "2020-07-01T02:40:00Z", { amount: 960 }), history: [tx("H1", "2020-06-30T10:00:00Z")] };
    const first = await call(body);
    const second = await call(body);
    expect(scored(first.json).score).toBe(scored(second.json).score);
    expect(scored(first.json).decision).toBe(scored(second.json).decision);
  });
});

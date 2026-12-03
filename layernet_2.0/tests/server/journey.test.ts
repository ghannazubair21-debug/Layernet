/**
 * End-to-end API journey against a real PostgreSQL engine (in-memory PGlite,
 * same migrations as the app): sign up → submit transaction → server-side
 * validation and rules scoring → persistence → result → history → analytics,
 * plus the failure paths (invalid input, duplicates, authentication, isolation,
 * origin checks, database errors).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as analyticsGET } from "@/app/api/analytics/route";
import { POST as signInPOST } from "@/app/api/auth/sign-in/route";
import { POST as signOutPOST } from "@/app/api/auth/sign-out/route";
import { POST as signUpPOST } from "@/app/api/auth/sign-up/route";
import { GET as sessionGET } from "@/app/api/auth/session/route";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as detailGET } from "@/app/api/transactions/[id]/route";
import { GET as listGET, POST as createPOST } from "@/app/api/transactions/route";
import { setDatabaseForTests } from "@/lib/server/db";
import { createInMemoryDatabase } from "@/lib/server/db/embedded";
import type { Database } from "@/lib/server/db/database";
import { apiRequest, cookieFrom } from "../support/http";

let db: Database;
let close: () => Promise<void>;
let alice = "";
let bob = "";

const PASSWORD = "demo-pass-2026";
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const validTx = (overrides: Record<string, unknown> = {}) => ({
  sourceTransactionId: "TX-1001",
  eventTime: "2026-11-27T12:00:00.000Z",
  amount: 10000,
  currency: "PKR",
  type: "Purchase",
  channel: "Web",
  location: "Lahore, PK",
  accountRef: "C-ALICE-1",
  deviceRef: "",
  ...overrides,
});

async function signUp(email: string, displayName: string): Promise<string> {
  const response = await signUpPOST(apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName, email, password: PASSWORD } }));
  expect(response.status).toBe(201);
  return cookieFrom(response);
}

async function create(cookie: string, body: unknown) {
  const response = await createPOST(apiRequest("/api/transactions", { method: "POST", body, cookie }));
  return { status: response.status, json: await response.json() };
}

beforeAll(async () => {
  process.env.LAYERNET_PSEUDONYM_KEY = "test-pseudonym-key-0123456789-abcdefghijklmnop";
  ({ db, close } = await createInMemoryDatabase());
  setDatabaseForTests(db);
  alice = await signUp("alice@example.test", "Alice Analyst");
  bob = await signUp("bob@example.test", "Bob Analyst");
});

afterAll(async () => {
  setDatabaseForTests(null);
  await close();
});

describe("authentication", () => {
  it("starts an HttpOnly, SameSite session on sign-up and identifies the user", async () => {
    const response = await signUpPOST(
      apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName: "Carol", email: "Carol@Example.test", password: PASSWORD } }),
    );
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^layernet_session=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    const session = await sessionGET(apiRequest("/api/auth/session", { cookie: cookieFrom(response) }));
    expect(await session.json()).toMatchObject({ user: { email: "carol@example.test", displayName: "Carol" } });
  });

  it("stores only a scrypt hash of the password and only a SHA-256 of the session token", async () => {
    const { rows } = await db.query("SELECT password_hash FROM users WHERE email = 'alice@example.test'");
    expect(String(rows[0].password_hash)).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(String(rows[0].password_hash)).not.toContain(PASSWORD);
    const token = alice.split("=")[1];
    const sessions = await db.query("SELECT token_sha256 FROM sessions");
    expect(sessions.rows.some((row) => row.token_sha256 === token)).toBe(false);
  });

  it("refuses a duplicate email with a field error", async () => {
    const response = await signUpPOST(
      apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName: "Again", email: "alice@example.test", password: PASSWORD } }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).issues[0].path).toBe("email");
  });

  it("validates sign-up input on the server", async () => {
    const response = await signUpPOST(apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName: "", email: "not-an-email", password: "short" } }));
    expect(response.status).toBe(422);
    const paths = (await response.json()).issues.map((issue: { path: string }) => issue.path);
    expect(paths).toEqual(expect.arrayContaining(["displayName", "email", "password"]));
  });

  it("signs in with the right password and uses one message for wrong password and unknown email", async () => {
    const ok = await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "ALICE@example.test", password: PASSWORD } }));
    expect(ok.status).toBe(200);
    const wrong = await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "alice@example.test", password: "wrong-pass-1" } }));
    const unknown = await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "nobody@example.test", password: "wrong-pass-1" } }));
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect((await wrong.json()).error).toBe((await unknown.json()).error);
  });

  it("locks sign-in for an email after five failures", async () => {
    await signUp("dave@example.test", "Dave");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "dave@example.test", password: "bad-password-9" } }));
    }
    const locked = await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "dave@example.test", password: PASSWORD } }));
    expect(locked.status).toBe(429);
  });

  it("rejects API access without a session, with a forged token, and after sign-out", async () => {
    expect((await listGET(apiRequest("/api/transactions"))).status).toBe(401);
    expect((await listGET(apiRequest("/api/transactions", { cookie: `layernet_session=${"A".repeat(43)}` }))).status).toBe(401);
    const response = await signInPOST(apiRequest("/api/auth/sign-in", { method: "POST", body: { email: "bob@example.test", password: PASSWORD } }));
    const cookie = cookieFrom(response);
    expect((await listGET(apiRequest("/api/transactions", { cookie }))).status).toBe(200);
    const out = await signOutPOST(apiRequest("/api/auth/sign-out", { method: "POST", cookie }));
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await listGET(apiRequest("/api/transactions", { cookie }))).status).toBe(401);
  });
});

describe("transaction journey", () => {
  let savedId = "";

  it("validates, scores on the server with rules v1.1, saves, and returns the explanation", async () => {
    const { status, json } = await create(alice, validTx());
    expect(status).toBe(201);
    savedId = json.transaction.id;
    // 10,000 → floor(log10(10000) × 10) = 40, + Web 8 = 48 → Clear / Low (thresholds 60 / 85).
    expect(json.transaction).toMatchObject({ transactionId: "TX-1001", score: 48, decision: "Clear", risk: "Low", amount: 10000, currency: "PKR" });
    expect(json.assessment).toMatchObject({ assessor: { kind: "rules", name: "LayerNet rules baseline", version: "1.1" }, scoreSemantics: "uncalibrated-heuristic" });
    expect(json.assessment.factors).toHaveLength(2);
    expect(json.assessment.inputSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(json.behaviour).toMatchObject({ accountSupplied: true, historicalTransactionCount: 0, usedInScore: false });
    expect(json.notices).toEqual([]);
  });

  it("never stores the raw account ID", async () => {
    const { rows } = await db.query("SELECT account_ref FROM transaction_facts WHERE source_transaction_id = 'TX-1001'");
    expect(String(rows[0].account_ref)).toMatch(/^hmac1:[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain("C-ALICE-1");
  });

  it("ignores any client-supplied score (strict schema refuses unknown fields)", async () => {
    const { status, json } = await create(alice, { ...validTx({ sourceTransactionId: "TX-FAKE" }), score: 0, decision: "Clear" });
    expect(status).toBe(422);
    expect(json.error).toMatch(/not valid/);
  });

  it("reaches Review and Block with the original thresholds", async () => {
    // 250,000 → amount capped at 50, + Withdrawal 15, POS −5 = 60 → Review (the lowest Review score).
    const review = await create(alice, validTx({ sourceTransactionId: "TX-1002", amount: 250000, type: "Withdrawal", channel: "POS", eventTime: "2026-11-27T13:00:00.000Z" }));
    expect(review.json.transaction).toMatchObject({ score: 60, decision: "Review", risk: "Medium" });
    // 50 + Withdrawal 15 + Web 8 + 02:00 UTC 12 = 85 → Block.
    const block = await create(alice, validTx({ sourceTransactionId: "TX-1003", amount: 500000, type: "Withdrawal", channel: "Web", eventTime: "2026-11-28T02:00:00.000Z" }));
    expect(block.json.transaction).toMatchObject({ score: 85, decision: "Block", risk: "High" });
    expect(block.json.behaviour.historicalTransactionCount).toBe(2);
    expect(block.json.behaviour.averageAmount).toBe(130000);
  });

  it("returns field-level errors for invalid input and saves nothing", async () => {
    const before = await db.query("SELECT count(*)::int AS n FROM transaction_facts");
    const { status, json } = await create(alice, {
      sourceTransactionId: "",
      eventTime: "not-a-date",
      amount: -5,
      currency: "rupees",
      type: "Gift",
      channel: "Fax",
      location: "",
    });
    expect(status).toBe(422);
    const paths = json.issues.map((issue: { path: string }) => issue.path);
    expect(paths).toEqual(expect.arrayContaining(["sourceTransactionId", "eventTime", "amount", "currency", "type", "channel", "location"]));
    const after = await db.query("SELECT count(*)::int AS n FROM transaction_facts");
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it("refuses amounts with more than 4 decimals and future timestamps", async () => {
    const decimals = await create(alice, validTx({ sourceTransactionId: "TX-DEC", amount: 1.23456 }));
    expect(decimals.status).toBe(422);
    const future = await create(alice, validTx({ sourceTransactionId: "TX-FUT", eventTime: new Date(Date.now() + 86_400_000).toISOString() }));
    expect(future.status).toBe(422);
    expect(future.json.issues[0].path).toBe("eventTime");
  });

  it("refuses a duplicate transaction ID without overwriting the saved record", async () => {
    const { status, json } = await create(alice, validTx({ amount: 999999 }));
    expect(status).toBe(409);
    expect(json.existingId).toBe(savedId);
    const detail = await detailGET(apiRequest(`/api/transactions/${savedId}`, { cookie: alice }), params(savedId));
    expect((await detail.json()).transaction.amount).toBe(10000);
  });

  it("rejects malformed JSON, wrong content type and oversized bodies", async () => {
    const malformed = await createPOST(apiRequest("/api/transactions", { method: "POST", rawBody: "{bad json", cookie: alice }));
    expect(malformed.status).toBe(400);
    const wrongType = await createPOST(apiRequest("/api/transactions", { method: "POST", rawBody: "x", cookie: alice, headers: { "content-type": "text/plain" } }));
    expect(wrongType.status).toBe(415);
    const huge = await createPOST(apiRequest("/api/transactions", { method: "POST", body: { pad: "x".repeat(20_000) }, cookie: alice }));
    expect(huge.status).toBe(413);
  });

  it("rejects cross-site writes", async () => {
    const response = await createPOST(
      apiRequest("/api/transactions", { method: "POST", body: validTx({ sourceTransactionId: "TX-CSRF" }), cookie: alice, headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }),
    );
    expect(response.status).toBe(403);
  });

  it("lists saved transactions newest first, with totals", async () => {
    const response = await listGET(apiRequest("/api/transactions?limit=10", { cookie: alice }));
    const json = await response.json();
    expect(json.total).toBe(3);
    expect(json.items.map((item: { transactionId: string }) => item.transactionId)).toEqual(["TX-1003", "TX-1002", "TX-1001"]);
    expect(JSON.stringify(json)).not.toContain("hmac1:");
    expect((await listGET(apiRequest("/api/transactions?limit=0", { cookie: alice }))).status).toBe(400);
  });

  it("aggregates analytics from the saved records only", async () => {
    const json = await (await analyticsGET(apiRequest("/api/analytics", { cookie: alice }))).json();
    expect(json).toMatchObject({ total: 3, byDecision: { Clear: 1, Review: 1, Block: 1 }, averageScore: 64.3 });
    expect(json.scoreBands.map((band: { value: number }) => band.value)).toEqual([0, 0, 1, 1, 1]);
    expect(json.trend).toHaveLength(3);
  });

  it("isolates users: Bob sees none of Alice's records and cannot open them", async () => {
    const list = await (await listGET(apiRequest("/api/transactions", { cookie: bob }))).json();
    expect(list).toEqual({ items: [], total: 0 });
    const detail = await detailGET(apiRequest(`/api/transactions/${savedId}`, { cookie: bob }), params(savedId));
    expect(detail.status).toBe(404);
    const analytics = await (await analyticsGET(apiRequest("/api/analytics", { cookie: bob }))).json();
    expect(analytics.total).toBe(0);
    expect(analytics.averageScore).toBeNull();
  });

  it("lets two users use the same transaction ID independently", async () => {
    const { status } = await create(bob, validTx());
    expect(status).toBe(201);
  });

  it("returns 404 for unknown or malformed ids", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await detailGET(apiRequest(`/api/transactions/${missing}`, { cookie: alice }), params(missing))).status).toBe(404);
    expect((await detailGET(apiRequest("/api/transactions/abc", { cookie: alice }), params("abc"))).status).toBe(404);
  });
});

describe("database integrity and failures", () => {
  it("keeps saved records append-only at the database level", async () => {
    await expect(db.query("UPDATE transaction_facts SET amount = 1")).rejects.toThrow(/immutable/);
    await expect(db.query("DELETE FROM risk_assessments")).rejects.toThrow(/append-only/);
  });

  it("reports a database failure as a safe 500 (health check 503) without internal details", async () => {
    const broken: Database = {
      query: () => Promise.reject(new Error("connection refused at 10.0.0.1 password=secret")),
      exec: () => Promise.reject(new Error("down")),
      transaction: () => Promise.reject(new Error("down")),
    };
    setDatabaseForTests(broken);
    try {
      const response = await listGET(apiRequest("/api/transactions", { cookie: alice }));
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toMatch(/10\.0\.0\.1|secret/);
      const health = await healthGET();
      expect(health.status).toBe(503);
    } finally {
      setDatabaseForTests(db);
    }
  });

  it("reports healthy when the database answers", async () => {
    const health = await healthGET();
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: "ok", database: { reachable: true, migrationsApplied: 2 } });
  });
});

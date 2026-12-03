/**
 * Bulk ingestion against a real PostgreSQL engine (in-memory PGlite, same
 * migrations as the app): uploads, preview, confirmation, processing, retries,
 * recovery, point-in-time behavioural context, external API, audit and
 * security boundaries.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signUpPOST } from "@/app/api/auth/sign-up/route";
import { GET as batchesGET, POST as batchesPOST } from "@/app/api/batches/route";
import { GET as batchGET } from "@/app/api/batches/[id]/route";
import { POST as confirmPOST } from "@/app/api/batches/[id]/confirm/route";
import { POST as cancelPOST } from "@/app/api/batches/[id]/cancel/route";
import { POST as retryPOST } from "@/app/api/batches/[id]/retry/route";
import { GET as rowsGET } from "@/app/api/batches/[id]/rows/route";
import { GET as templateGET } from "@/app/api/batches/template/route";
import { GET as batchRowsGET } from "@/app/api/batch-rows/route";
import { GET as keysGET, POST as keysPOST } from "@/app/api/api-keys/route";
import { POST as revokePOST } from "@/app/api/api-keys/[id]/revoke/route";
import { POST as v1BatchesPOST } from "@/app/api/v1/batches/route";
import { GET as v1BatchGET } from "@/app/api/v1/batches/[id]/route";
import { GET as v1RowsGET } from "@/app/api/v1/batches/[id]/rows/route";
import { GET as detailGET } from "@/app/api/transactions/[id]/route";
import { POST as createPOST } from "@/app/api/transactions/route";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import { createApiKey } from "@/lib/server/auth/apiKeys";
import { setDatabaseForTests } from "@/lib/server/db";
import { createInMemoryDatabase } from "@/lib/server/db/embedded";
import type { Database } from "@/lib/server/db/database";
import { MAX_ROW_ATTEMPTS, runBatch } from "@/lib/server/ingestion/engine";
import { setBatchSchedulerForTests } from "@/lib/server/ingestion/scheduler";
import { consumeRateLimit } from "@/lib/server/limits/rateLimit";
import { MAX_BATCH_ROWS, MAX_UPLOAD_BYTES } from "@/lib/ingestion/spec";
import { ORIGIN, apiRequest, cookieFrom } from "../support/http";
import { syntheticTransactions, toCsv } from "../support/fixtures";

let db: Database;
let close: () => Promise<void>;
let alice = "";
let bob = "";
let aliceId = "";
const scheduled: string[] = [];
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const HEADER = "sourceTransactionId,eventTime,amount,currency,type,channel,location,accountRef,deviceRef";

async function signUp(email: string): Promise<string> {
  const response = await signUpPOST(apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName: email.split("@")[0], email, password: "batch-pass-2026" } }));
  expect(response.status).toBe(201);
  return cookieFrom(response);
}

async function upload(cookie: string, text: string, options: { type?: string; name?: string; headers?: Record<string, string> } = {}) {
  const response = await batchesPOST(apiRequest("/api/batches", {
    method: "POST",
    rawBody: text,
    cookie,
    headers: { "content-type": options.type ?? "text/csv", "x-file-name": encodeURIComponent(options.name ?? "transactions.csv"), ...options.headers },
  }));
  return { status: response.status, json: await response.json() };
}

async function getBatchJson(cookie: string, id: string) {
  const response = await batchGET(apiRequest(`/api/batches/${id}`, { cookie }), params(id));
  return { status: response.status, json: await response.json() };
}

async function rows(cookie: string, id: string, query = "") {
  const response = await rowsGET(apiRequest(`/api/batches/${id}/rows${query}`, { cookie }), params(id));
  return { status: response.status, json: await response.json() };
}

async function confirm(cookie: string, id: string) {
  const response = await confirmPOST(apiRequest(`/api/batches/${id}/confirm`, { method: "POST", cookie }), params(id));
  return { status: response.status, json: await response.json() };
}

async function processAll(id: string) {
  for (let run = 0; run < 20; run += 1) {
    const outcome = await runBatch(db, id);
    if (outcome.acquired && outcome.finished) return outcome;
  }
  throw new Error("batch did not finish");
}

async function factCount(ownerId: string) {
  const { rows: found } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE owner_id = $1", [ownerId]);
  return Number(found[0].n);
}

function csv(lines: string[]) {
  return [HEADER, ...lines].join("\n") + "\n";
}

beforeAll(async () => {
  process.env.LAYERNET_PSEUDONYM_KEY = "test-pseudonym-key-0123456789-abcdefghijklmnop";
  ({ db, close } = await createInMemoryDatabase());
  setDatabaseForTests(db);
  setBatchSchedulerForTests((id) => scheduled.push(id));
  alice = await signUp("alice.batch@example.test");
  bob = await signUp("bob.batch@example.test");
  const { rows: users } = await db.query("SELECT id FROM users WHERE email = 'alice.batch@example.test'");
  aliceId = String(users[0].id);
});

afterAll(async () => {
  setBatchSchedulerForTests(null);
  setDatabaseForTests(null);
  await close();
});

beforeEach(async () => {
  scheduled.length = 0;
  // Upload limits are per hour; each test starts with fresh counters.
  await db.query("DELETE FROM rate_limit_windows");
});

describe("CSV upload, preview and confirmation", () => {
  it("validates every row, reports reasons and saves nothing before confirmation", async () => {
    const before = await factCount(aliceId);
    const result = await upload(alice, csv([
      "UP-1,2026-03-01T10:00:00Z,1500,PKR,Purchase,Web,\"Lahore, PK\",ACC-SECRET-1,DEV-1",
      "UP-2,2026-03-01T11:00:00Z,,PKR,Purchase,Web,Lahore,ACC-SECRET-1,",
      "UP-3,not-a-date,10,PKR,Gift,Web,Lahore,,",
      "UP-1,2026-03-02T10:00:00Z,99,PKR,Purchase,Web,Lahore,,",
      "UP-4,2026-03-02T10:00:00Z,12.345678,usd,Refund,POS,Karachi,,",
      "UP-5,2026-03-03T10:00:00Z,250000,PKR,Withdrawal,Mobile,Karachi,ACC-SECRET-2,",
    ]));
    expect(result.status).toBe(201);
    const batch = result.json.batch;
    expect(batch.status).toBe("awaiting_confirmation");
    expect(batch.source).toBe("csv-upload");
    expect(batch.fileName).toBe("transactions.csv");
    expect(batch.totalRows).toBe(6);
    expect(batch.counts).toMatchObject({ pending: 2, invalid: 3, duplicate: 1, processed: 0 });
    expect(await factCount(aliceId)).toBe(before);
    expect(scheduled).toEqual([]);

    const rejected = await rows(alice, batch.id, "?status=invalid,duplicate&sort=row");
    expect(rejected.json.items.map((row: { rowNumber: number }) => row.rowNumber)).toEqual([2, 3, 4, 5]);
    const reasons = Object.fromEntries(rejected.json.items.map((row: { rowNumber: number; issues: { path: string; message: string }[] }) => [row.rowNumber, row.issues]));
    expect(reasons[2]).toContainEqual({ path: "amount", message: "Amount is required." });
    expect(reasons[3].map((issue: { path: string }) => issue.path)).toEqual(expect.arrayContaining(["eventTime", "type"]));
    expect(reasons[4][0].message).toMatch(/Duplicate of row 1/);
    expect(reasons[5].map((issue: { path: string }) => issue.path)).toEqual(expect.arrayContaining(["amount", "currency"]));
    // Rejected rows keep no submitted values.
    const stored = await db.query("SELECT input FROM ingestion_rows WHERE batch_id = $1 AND status IN ('invalid', 'duplicate')", [batch.id]);
    expect(stored.rows.every((row) => row.input === null)).toBe(true);

    const confirmed = await confirm(alice, batch.id);
    expect(confirmed.status).toBe(200);
    expect(confirmed.json.batch.status).toBe("queued");
    expect(scheduled).toEqual([batch.id]);
    const outcome = await processAll(batch.id);
    expect(outcome).toMatchObject({ finished: true, status: "partially_failed" });
    const done = (await getBatchJson(alice, batch.id)).json.batch;
    expect(done.counts).toMatchObject({ processed: 2, pending: 0, invalid: 3, duplicate: 1, failed: 0 });
    expect(done.doneRows).toBe(done.eligibleRows);
    expect(await factCount(aliceId)).toBe(before + 2);
    // A second confirmation is refused.
    expect((await confirm(alice, batch.id)).status).toBe(409);
  });

  it("scores every row with the same rules as the single-transaction form", async () => {
    const lines = syntheticTransactions(3, 10, 7, "PARITY");
    const result = await upload(alice, toCsv(lines));
    await confirm(alice, result.json.batch.id);
    await processAll(result.json.batch.id);
    const { rows: stored } = await db.query(
      `SELECT f.source_transaction_id, a.score, a.decision, a.assessor, f.provenance FROM ingestion_rows r
       JOIN transaction_facts f ON f.id = r.transaction_id JOIN risk_assessments a ON a.transaction_id = f.id
       WHERE r.batch_id = $1`,
      [result.json.batch.id],
    );
    expect(stored).toHaveLength(30);
    for (const row of stored) {
      const source = lines.find((line) => line.sourceTransactionId === row.source_transaction_id)!;
      const expected = analyzeTransaction({ transactionId: source.sourceTransactionId, timestamp: source.eventTime, amount: source.amount, currency: source.currency, type: source.type, channel: source.channel, location: source.location });
      expect(Number(row.score)).toBe(expected.riskScore);
      expect(row.decision).toBe(expected.decision);
      expect(row.assessor).toMatchObject({ kind: "rules", version: "1.1" });
      expect(row.provenance).toMatchObject({ kind: "csv-upload", batchId: result.json.batch.id });
    }
    // The same input entered manually by another user gets the identical score.
    const sample = lines[0];
    const manual = await createPOST(apiRequest("/api/transactions", { method: "POST", cookie: bob, body: sample }));
    const manualJson = await manual.json();
    expect(manual.status).toBe(201);
    expect(manualJson.assessment.score).toBe(Number(stored.find((row) => row.source_transaction_id === sample.sourceTransactionId)!.score));
  });

  it("accepts a JSON collection and refuses client-supplied scores", async () => {
    const body = JSON.stringify({
      transactions: [
        { sourceTransactionId: "JS-1", eventTime: "2026-04-01T08:00:00+05:00", amount: 100, currency: "PKR", type: "Purchase", channel: "POS", location: "Lahore" },
        { sourceTransactionId: "JS-2", eventTime: "2026-04-01T09:00:00Z", amount: 100, currency: "PKR", type: "Purchase", channel: "POS", location: "Lahore", riskScore: 1 },
        "not an object",
      ],
    });
    const result = await upload(alice, body, { type: "application/json", name: "batch.json" });
    expect(result.status).toBe(201);
    expect(result.json.batch.source).toBe("json-upload");
    expect(result.json.batch.counts).toMatchObject({ pending: 1, invalid: 2 });
    const rejected = await rows(alice, result.json.batch.id, "?status=invalid&sort=row");
    expect(rejected.json.items[0].issues[0].message).toMatch(/calculates risk scores/);
    expect(rejected.json.items[1].issues[0].message).toBe("Each transaction must be a JSON object.");
  });

  it("marks IDs that are already saved as duplicates and links to the saved record", async () => {
    const manual = await createPOST(apiRequest("/api/transactions", { method: "POST", cookie: alice, body: { sourceTransactionId: "EXIST-1", eventTime: "2026-02-01T00:00:00Z", amount: 5, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore" } }));
    const saved = await manual.json();
    const result = await upload(alice, csv(["EXIST-1,2026-02-01T00:00:00Z,999,PKR,Purchase,Web,Lahore,,"]));
    expect(result.json.batch.counts).toMatchObject({ duplicate: 1, pending: 0 });
    const dup = await rows(alice, result.json.batch.id, "?status=duplicate");
    expect(dup.json.items[0].transactionId).toBe(saved.transaction.id);
    // Confirming a batch with nothing to process ends as failed with a reason, and saves nothing.
    await confirm(alice, result.json.batch.id);
    const outcome = await processAll(result.json.batch.id);
    expect(outcome).toMatchObject({ status: "failed" });
  });

  it("discards a previewed batch without processing it", async () => {
    const result = await upload(alice, csv(["DISCARD-1,2026-02-01T00:00:00Z,5,PKR,Purchase,Web,Lahore,,"]));
    const id = result.json.batch.id;
    const cancelled = await cancelPOST(apiRequest(`/api/batches/${id}/cancel`, { method: "POST", cookie: alice }), params(id));
    expect(cancelled.status).toBe(200);
    expect((await cancelled.json()).batch.status).toBe("cancelled");
    expect((await confirm(alice, id)).status).toBe(409);
    expect(await runBatch(db, id)).toEqual({ acquired: false });
    const { rows: found } = await db.query("SELECT 1 FROM transaction_facts WHERE source_transaction_id = 'DISCARD-1'");
    expect(found).toHaveLength(0);
  });

  it("serves header-only templates", async () => {
    const csvTemplate = await templateGET(apiRequest("/api/batches/template?format=csv", { cookie: alice }));
    expect(await csvTemplate.text()).toBe(`${HEADER}\r\n`);
    expect(csvTemplate.headers.get("content-disposition")).toMatch(/attachment/);
    const jsonTemplate = await templateGET(apiRequest("/api/batches/template?format=json", { cookie: alice }));
    expect(JSON.parse(await jsonTemplate.text())).toEqual({ transactions: [] });
  });
});

describe("file-level validation and limits", () => {
  it.each([
    ["unknown column", "sourceTransactionId,eventTime,amount,currency,type,channel,location,colour\n", 422, /Unknown column/],
    ["missing column", "sourceTransactionId,eventTime,amount\n", 422, /Missing required columns/],
    ["score column", `${HEADER},riskScore\n`, 422, /calculates risk scores/],
    ["broken quotes", `${HEADER}\n"X-1,2026-01-01T00:00:00Z,1,PKR,Purchase,Web,Lahore,,\n`, 422, /never closed/],
    ["no rows", `${HEADER}\n`, 422, /no transactions/],
  ])("refuses a file with %s", async (_label, text, status, message) => {
    const result = await upload(alice, text);
    expect(result.status).toBe(status);
    expect(result.json.error).toMatch(message);
  });

  it("refuses more than the row limit", async () => {
    const line = "R,2026-01-01T00:00:00Z,1,PKR,Purchase,Web,Lahore,,";
    const result = await upload(alice, csv(Array.from({ length: MAX_BATCH_ROWS + 1 }, (_, i) => line.replace("R", `R-${i}`))));
    expect(result.status).toBe(422);
    expect(result.json.error).toMatch(/limit is 10,000/);
  });

  it("refuses oversized, mistyped and non-UTF-8 uploads", async () => {
    const big = await upload(alice, `${HEADER}\n${"x".repeat(MAX_UPLOAD_BYTES)}`);
    expect(big.status).toBe(413);
    const wrongType = await upload(alice, "a", { type: "text/plain", name: "transactions.txt" });
    expect(wrongType.status).toBe(415);
    const response = await batchesPOST(new Request(`${ORIGIN}/api/batches`, {
      method: "POST",
      headers: { host: "127.0.0.1:3040", origin: ORIGIN, "sec-fetch-site": "same-origin", cookie: alice, "content-type": "text/csv", "x-file-name": "a.csv" },
      body: new Uint8Array([0xff, 0xfe, 0x00, 0x41]),
    }));
    expect(response.status).toBe(400);
  });
});

describe("processing order and point-in-time behavioural context", () => {
  it("records one account's rows chronologically even when the file is not sorted", async () => {
    const result = await upload(alice, csv([
      "ORD-3,2026-05-03T10:00:00Z,300,PKR,Purchase,Web,Lahore,ACC-ORDER,",
      "ORD-1,2026-05-01T10:00:00Z,100,PKR,Purchase,Web,Lahore,ACC-ORDER,",
      "ORD-2,2026-05-02T10:00:00Z,200,PKR,Purchase,Web,Lahore,ACC-ORDER,",
    ]));
    await confirm(alice, result.json.batch.id);
    await processAll(result.json.batch.id);
    const { rows: facts } = await db.query(
      "SELECT id, source_transaction_id, ingested_at FROM transaction_facts WHERE source_transaction_id LIKE 'ORD-%' ORDER BY ingested_at",
    );
    expect(facts.map((row) => row.source_transaction_id)).toEqual(["ORD-1", "ORD-2", "ORD-3"]);
    const history = await Promise.all(facts.map(async (fact) => {
      const response = await detailGET(apiRequest(`/api/transactions/${fact.id}`, { cookie: alice }), params(String(fact.id)));
      return (await response.json()).behaviour.historicalTransactionCount;
    }));
    expect(history).toEqual([0, 1, 2]);
  });

  it("does not show a back-dated arrival as history known to an earlier assessment", async () => {
    const later = await upload(alice, csv(["BD-LATE,2026-06-10T10:00:00Z,100,PKR,Purchase,Web,Lahore,ACC-BACKDATE,"]));
    await confirm(alice, later.json.batch.id);
    await processAll(later.json.batch.id);
    // Arrives afterwards, but happened earlier.
    const early = await upload(alice, csv(["BD-EARLY,2026-06-01T10:00:00Z,100,PKR,Purchase,Web,Lahore,ACC-BACKDATE,"]));
    await confirm(alice, early.json.batch.id);
    await processAll(early.json.batch.id);
    const newest = await upload(alice, csv(["BD-NEWEST,2026-06-20T10:00:00Z,100,PKR,Purchase,Web,Lahore,ACC-BACKDATE,"]));
    await confirm(alice, newest.json.batch.id);
    await processAll(newest.json.batch.id);

    const historyOf = async (sourceId: string) => {
      const { rows: found } = await db.query("SELECT id FROM transaction_facts WHERE source_transaction_id = $1", [sourceId]);
      const id = String(found[0].id);
      return (await (await detailGET(apiRequest(`/api/transactions/${id}`, { cookie: alice }), params(id))).json()).behaviour.historicalTransactionCount;
    };
    expect(await historyOf("BD-LATE")).toBe(0); // BD-EARLY was not yet recorded when BD-LATE was assessed
    expect(await historyOf("BD-EARLY")).toBe(0); // BD-LATE happened after BD-EARLY
    expect(await historyOf("BD-NEWEST")).toBe(2); // both were recorded and earlier
  });
});

describe("retries, failures and recovery", () => {
  it("retries a row after a transient failure without duplicating anything", async () => {
    const result = await upload(alice, toCsv(syntheticTransactions(2, 10, 11, "TRANSIENT")));
    const id = result.json.batch.id;
    await confirm(alice, id);
    const modes: string[] = [];
    const outcome = await runBatch(db, id, {
      failureInjector: (rowNumber, attempt) => rowNumber === 5 && attempt === 1,
      onChunk: (info) => modes.push(info.mode),
    });
    expect(outcome).toMatchObject({ finished: true, status: "completed" });
    expect(modes[0]).toBe("row-by-row");
    const { rows: row5 } = await db.query("SELECT status, attempts FROM ingestion_rows WHERE batch_id = $1 AND row_number = 5", [id]);
    expect(row5[0]).toMatchObject({ status: "processed", attempts: 2 });
    const { rows: facts } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id LIKE 'TRANSIENT-%'");
    expect(facts[0].n).toBe(20);
  });

  it("marks a persistently failing row as failed, then completes it on a user retry", async () => {
    const result = await upload(alice, toCsv(syntheticTransactions(1, 5, 12, "PERSIST")));
    const id = result.json.batch.id;
    await confirm(alice, id);
    const inject = (rowNumber: number) => rowNumber === 3;
    let outcome;
    for (let run = 0; run < 10; run += 1) {
      outcome = await runBatch(db, id, { failureInjector: inject });
      if (outcome.acquired && outcome.finished) break;
    }
    expect(outcome).toMatchObject({ finished: true, status: "partially_failed" });
    const failed = await rows(alice, id, "?status=failed");
    expect(failed.json.items).toHaveLength(1);
    expect(failed.json.items[0]).toMatchObject({ rowNumber: 3, attempts: MAX_ROW_ATTEMPTS });
    expect(failed.json.items[0].issues[0].message).toMatch(/Processing failed after 3 attempts/);

    const retried = await retryPOST(apiRequest(`/api/batches/${id}/retry`, { method: "POST", cookie: alice }), params(id));
    expect(retried.status).toBe(200);
    expect((await retried.json()).requeued).toBe(1);
    expect(scheduled).toContain(id);
    expect(await processAll(id)).toMatchObject({ status: "completed" });
    const again = await retryPOST(apiRequest(`/api/batches/${id}/retry`, { method: "POST", cookie: alice }), params(id));
    expect(again.status).toBe(409);
  });

  it("resumes an interrupted batch once its lease expires, with no duplicate records", async () => {
    const lines = syntheticTransactions(2, 20, 13, "RESUME");
    const result = await upload(alice, toCsv(lines));
    const id = result.json.batch.id;
    await confirm(alice, id);
    // A run that stops after its first chunk (e.g. the function hit its time limit).
    let chunks = 0;
    await expect(runBatch(db, id, { chunkSize: 10, onChunk: () => {
      chunks += 1;
      if (chunks === 1) throw new Error("simulated crash");
    } })).rejects.toThrow("simulated crash");
    // A run that died without releasing its lease: others must wait for it to expire.
    await db.query("UPDATE ingestion_batches SET lease_token = gen_random_uuid(), lease_expires_at = now() + interval '1 minute' WHERE id = $1", [id]);
    expect(await runBatch(db, id)).toEqual({ acquired: false });
    const status = await getBatchJson(alice, id);
    expect(status.json.batch.stalled).toBe(false);
    expect(status.json.batch.counts.processed).toBe(10);

    await db.query("UPDATE ingestion_batches SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [id]);
    scheduled.length = 0;
    const stalled = await getBatchJson(alice, id);
    expect(stalled.json.batch.stalled).toBe(true);
    expect(scheduled).toEqual([id]); // a status request resumes it
    expect(await processAll(id)).toMatchObject({ status: "completed" });
    const { rows: facts } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id LIKE 'RESUME-%'");
    expect(facts[0].n).toBe(40);
  });

  it("lets only one run process a batch at a time", async () => {
    const result = await upload(alice, toCsv(syntheticTransactions(2, 30, 14, "CONCUR")));
    const id = result.json.batch.id;
    await confirm(alice, id);
    const outcomes = await Promise.all([runBatch(db, id, { chunkSize: 5 }), runBatch(db, id, { chunkSize: 5 })]);
    expect(outcomes.filter((outcome) => outcome.acquired)).toHaveLength(1);
    await processAll(id).catch(() => undefined);
    const { rows: facts } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id LIKE 'CONCUR-%'");
    expect(facts[0].n).toBe(60);
  });

  it("treats a row saved by another path mid-batch as a duplicate, not a second record", async () => {
    const result = await upload(alice, csv(["RACE-1,2026-01-05T00:00:00Z,10,PKR,Purchase,Web,Lahore,,", "RACE-2,2026-01-06T00:00:00Z,10,PKR,Purchase,Web,Lahore,,"]));
    const id = result.json.batch.id;
    await confirm(alice, id);
    await createPOST(apiRequest("/api/transactions", { method: "POST", cookie: alice, body: { sourceTransactionId: "RACE-2", eventTime: "2026-01-06T00:00:00Z", amount: 10, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore" } }));
    expect(await processAll(id)).toMatchObject({ status: "completed" });
    const all = await rows(alice, id, "?sort=row");
    expect(all.json.items.map((row: { status: string }) => row.status)).toEqual(["processed", "duplicate"]);
    const { rows: facts } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id = 'RACE-2'");
    expect(facts[0].n).toBe(1);
  });
});

describe("results and filters", () => {
  it("filters by risk, account, type, dates, batch and status, highest scores first", async () => {
    const result = await upload(alice, csv([
      "F-HIGH,2026-07-01T02:00:00Z,900000,PKR,Withdrawal,Web,Lahore,ACC-FILTER,",
      "F-MED,2026-07-02T12:00:00Z,250000,PKR,Withdrawal,Web,Lahore,ACC-FILTER,",
      "F-LOW,2026-07-03T12:00:00Z,50,PKR,Purchase,POS,Lahore,ACC-OTHER,",
      "F-BAD,2026-07-03T12:00:00Z,-1,PKR,Purchase,POS,Lahore,,",
    ]));
    const id = result.json.batch.id;
    await confirm(alice, id);
    await processAll(id);
    const summary = (await getBatchJson(alice, id)).json.batch;
    expect(summary.risk).toEqual({ high: 1, medium: 1, low: 1 });

    const query = async (q: string) => {
      const response = await batchRowsGET(apiRequest(`/api/batch-rows?batchId=${id}${q}`, { cookie: alice }));
      return (await response.json()).items.map((row: { sourceTransactionId: string }) => row.sourceTransactionId);
    };
    expect(await query("&status=processed")).toEqual(["F-HIGH", "F-MED", "F-LOW"]);
    expect(await query("&risk=High")).toEqual(["F-HIGH"]);
    expect(await query("&risk=Medium")).toEqual(["F-MED"]);
    expect(await query("&account=ACC-FILTER")).toEqual(["F-HIGH", "F-MED"]);
    expect(await query("&type=Purchase&status=processed")).toEqual(["F-LOW"]);
    expect(await query("&from=2026-07-02&to=2026-07-02")).toEqual(["F-MED"]);
    expect(await query("&risk=Low")).toEqual(["F-LOW"]); // rejected rows have no score, so no risk level
    const invalid = await batchRowsGET(apiRequest(`/api/batch-rows?batchId=${id}&status=invalid`, { cookie: alice }));
    expect((await invalid.json()).items[0].sourceTransactionId).toBe("F-BAD");
    const bad = await batchRowsGET(apiRequest("/api/batch-rows?risk=Critical", { cookie: alice }));
    expect(bad.status).toBe(400);
  });
});

describe("security boundaries for browser routes", () => {
  it("requires a session, hides other users' batches and checks the origin of writes", async () => {
    const result = await upload(alice, csv(["SEC-1,2026-01-01T00:00:00Z,1,PKR,Purchase,Web,Lahore,,"]));
    const id = result.json.batch.id;
    expect((await batchesGET(apiRequest("/api/batches"))).status).toBe(401);
    expect((await upload("", "x")).status).toBe(401);
    expect((await getBatchJson(bob, id)).status).toBe(404);
    expect((await rows(bob, id)).status).toBe(404);
    expect((await confirm(bob, id)).status).toBe(404);
    expect((await batchesGET(apiRequest("/api/batches", { cookie: bob })).then((r) => r.json())).items.some((b: { id: string }) => b.id === id)).toBe(false);
    const crossSite = await batchesPOST(apiRequest("/api/batches", { method: "POST", rawBody: "x", cookie: alice, headers: { origin: "https://evil.test", "sec-fetch-site": "cross-site", "content-type": "text/csv" } }));
    expect(crossSite.status).toBe(403);
    const otherUsersRows = await batchRowsGET(apiRequest(`/api/batch-rows?batchId=${id}`, { cookie: bob }));
    expect((await otherUsersRows.json()).items).toEqual([]);
  });

  it("rate-limits with shared counters", async () => {
    const policy = { name: "test-policy", limit: 2, windowMs: 60_000 };
    const now = Date.parse("2026-12-01T00:00:10Z");
    expect(await consumeRateLimit(db, policy, "subject", now)).toEqual({ allowed: true });
    expect(await consumeRateLimit(db, policy, "subject", now)).toEqual({ allowed: true });
    expect(await consumeRateLimit(db, policy, "subject", now)).toEqual({ allowed: false, retryAfterSeconds: 50 });
    expect(await consumeRateLimit(db, policy, "subject", now + 60_000)).toEqual({ allowed: true });
  });
});

describe("external ingestion API", () => {
  let writeKey = "";
  let readOnlyKey = "";

  const v1 = (path: string, init: { method?: string; key?: string | null; body?: string; headers?: Record<string, string> } = {}) =>
    new Request(`${ORIGIN}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.body,
    });

  const payload = (prefix: string) => JSON.stringify({
    transactions: [
      { sourceTransactionId: `${prefix}-1`, eventTime: "2026-08-01T10:00:00Z", amount: 75000, currency: "PKR", type: "Withdrawal", channel: "Mobile", location: "Karachi", accountRef: "API-ACCOUNT-RAW" },
      { sourceTransactionId: `${prefix}-2`, eventTime: "2026-08-01T11:00:00Z", amount: 20, currency: "PKR", type: "Purchase", channel: "POS", location: "Karachi" },
      { sourceTransactionId: `${prefix}-3`, eventTime: "2026-08-01T12:00:00Z", amount: 20, currency: "PKR", type: "Purchase", channel: "POS", location: "Karachi", score: 0 },
    ],
  });

  beforeAll(async () => {
    const created = await keysPOST(apiRequest("/api/api-keys", { method: "POST", cookie: alice, body: { name: "Core banking", scopes: ["ingest:write", "ingest:read"], expiresInDays: 90 } }));
    expect(created.status).toBe(201);
    const createdJson = await created.json();
    writeKey = createdJson.key;
    expect(writeKey).toMatch(/^lnk_[a-z0-9]{12}_[A-Za-z0-9_-]{43}$/);
    const readOnly = await keysPOST(apiRequest("/api/api-keys", { method: "POST", cookie: alice, body: { name: "Reporting", scopes: ["ingest:read"], expiresInDays: 30 } }));
    readOnlyKey = (await readOnly.json()).key;
  });

  it("stores only a hash of each key and never lists the secret", async () => {
    // The secret is the fixed-length tail after "lnk_<12>_"; base64url secrets can themselves contain "_".
    const secret = writeKey.slice("lnk_".length + 12 + 1);
    expect(secret).toHaveLength(43);
    const listed = await (await keysGET(apiRequest("/api/api-keys", { cookie: alice }))).json();
    expect(JSON.stringify(listed)).not.toContain(secret);
    const { rows: stored } = await db.query("SELECT row_to_json(k)::text AS t FROM api_keys k");
    expect(stored.some((row) => String(row.t).includes(writeKey))).toBe(false);
    expect(stored.some((row) => String(row.t).includes(secret))).toBe(false);
  });

  it("accepts a batch, queues it, and processes it with server-side scores", async () => {
    const response = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: writeKey, body: payload("API"), headers: { "idempotency-key": "erp-2026-08-01" } }));
    expect(response.status).toBe(202);
    const json = await response.json();
    expect(json.batch).toMatchObject({ status: "queued", totalRows: 3, rows: { pending: 2, invalid: 1 } });
    expect(json.rejectedRows).toEqual([expect.objectContaining({ row: 3, status: "invalid", sourceTransactionId: "API-3" })]);
    expect(response.headers.get("location")).toBe(`/api/v1/batches/${json.batch.id}`);
    expect(scheduled).toContain(json.batch.id);
    await processAll(json.batch.id);

    const status = await (await v1BatchGET(v1(`/api/v1/batches/${json.batch.id}`, { key: readOnlyKey }), params(json.batch.id))).json();
    expect(status.batch).toMatchObject({ status: "partially_failed", rows: { processed: 2, invalid: 1 }, progress: { done: 2, total: 2 } });
    const rowsJson = await (await v1RowsGET(v1(`/api/v1/batches/${json.batch.id}/rows?status=processed`, { key: readOnlyKey }), params(json.batch.id))).json();
    expect(rowsJson.items.map((row: { score: number }) => typeof row.score)).toEqual(["number", "number"]);
    const { rows: provenance } = await db.query("SELECT provenance FROM transaction_facts WHERE source_transaction_id = 'API-1'");
    expect(provenance[0].provenance).toMatchObject({ kind: "api", batchId: json.batch.id });
  });

  it("is idempotent: a retried request returns the original batch, a reused key with another body is refused", async () => {
    const first = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: writeKey, body: payload("IDEM"), headers: { "idempotency-key": "idem-1" } }));
    const firstJson = await first.json();
    const again = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: writeKey, body: payload("IDEM"), headers: { "idempotency-key": "idem-1" } }));
    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await again.json()).batch.id).toBe(firstJson.batch.id);
    const conflict = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: writeKey, body: payload("OTHER"), headers: { "idempotency-key": "idem-1" } }));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_key_reused");
    const { rows: batches } = await db.query("SELECT count(*)::int AS n FROM ingestion_batches WHERE idempotency_key = 'idem-1'");
    expect(batches[0].n).toBe(1);
    const missing = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: writeKey, body: payload("NOKEY") }));
    expect(missing.status).toBe(400);
  });

  it("rejects missing, malformed, wrong, revoked and expired keys, and enforces scopes", async () => {
    const status = async (key: string | null, headers: Record<string, string> = {}) =>
      (await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key, body: payload("AUTH"), headers: { "idempotency-key": `auth-${Math.random()}`, ...headers } }))).status;
    expect(await status(null)).toBe(401);
    expect(await status("not-a-key")).toBe(401);
    expect(await status(writeKey.slice(0, -1) + (writeKey.endsWith("A") ? "B" : "A"))).toBe(401);
    expect(await status(null, { cookie: alice })).toBe(401); // a browser session is not an API credential
    expect(await status(readOnlyKey)).toBe(403);

    const temp = await (await keysPOST(apiRequest("/api/api-keys", { method: "POST", cookie: alice, body: { name: "Temp", scopes: ["ingest:write"], expiresInDays: 30 } }))).json();
    expect(await status(temp.key)).toBe(202);
    const revoked = await revokePOST(apiRequest(`/api/api-keys/${temp.apiKey.id}/revoke`, { method: "POST", cookie: alice }), params(temp.apiKey.id));
    expect((await revoked.json()).apiKey.state).toBe("revoked");
    const afterRevoke = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: temp.key, body: payload("AUTH2"), headers: { "idempotency-key": "after-revoke" } }));
    expect(afterRevoke.status).toBe(401);
    expect((await afterRevoke.json()).error.message).toMatch(/revoked/);

    const old = await createApiKey(db, aliceId, { name: "Old", scopes: ["ingest:write"], expiresInDays: 30 }, new Date(Date.now() - 40 * 86_400_000));
    const expired = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: old.key, body: payload("AUTH3"), headers: { "idempotency-key": "expired" } }));
    expect(expired.status).toBe(401);
    expect((await expired.json()).error.message).toMatch(/expired/);
    // Bob cannot revoke Alice's key.
    const keys = await (await keysGET(apiRequest("/api/api-keys", { cookie: alice }))).json();
    const crossRevoke = await revokePOST(apiRequest(`/api/api-keys/${keys.items[0].id}/revoke`, { method: "POST", cookie: bob }), params(keys.items[0].id));
    expect(crossRevoke.status).toBe(404);
  });

  it("keeps API batches owner-scoped and refuses malformed payloads", async () => {
    const bobKey = await (await keysPOST(apiRequest("/api/api-keys", { method: "POST", cookie: bob, body: { name: "Bob", scopes: ["ingest:read", "ingest:write"], expiresInDays: 30 } }))).json();
    const alicesBatch = (await (await batchesGET(apiRequest("/api/batches", { cookie: alice }))).json()).items[0].id;
    const cross = await v1BatchGET(v1(`/api/v1/batches/${alicesBatch}`, { key: bobKey.key }), params(alicesBatch));
    expect(cross.status).toBe(404);
    const badJson = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: bobKey.key, body: "{", headers: { "idempotency-key": "bad-json" } }));
    expect((await badJson.json()).error.code).toBe("invalid_json");
    const wrongShape = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: bobKey.key, body: JSON.stringify({ rows: [] }), headers: { "idempotency-key": "wrong-shape" } }));
    expect(wrongShape.status).toBe(422);
    // A workspace/owner field in the body cannot redirect the batch: unknown fields are rejected per row.
    const smuggle = await v1BatchesPOST(v1("/api/v1/batches", { method: "POST", key: bobKey.key, body: JSON.stringify({ transactions: [{ sourceTransactionId: "S-1", eventTime: "2026-01-01T00:00:00Z", amount: 1, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore", ownerId: aliceId }] }), headers: { "idempotency-key": "smuggle" } }));
    const smuggleJson = await smuggle.json();
    expect(smuggleJson.batch.rows.invalid).toBe(1);
    const { rows: owners } = await db.query("SELECT owner_id FROM ingestion_batches WHERE id = $1", [smuggleJson.batch.id]);
    expect(owners[0].owner_id).not.toBe(aliceId);
  });
});

describe("audit trail and data protection", () => {
  it("records ingestion and credential events without values or raw account IDs", async () => {
    const { rows: events } = await db.query("SELECT action, details::text AS details FROM audit_events WHERE owner_id = $1", [aliceId]);
    const actions = new Set(events.map((row) => row.action));
    for (const action of ["batch.uploaded", "batch.confirmed", "batch.completed", "batch.cancelled", "batch.retry_requested", "api.batch_submitted", "api.idempotent_replay", "api_key.created", "api_key.revoked", "api_key.rejected"]) {
      expect(actions).toContain(action);
    }
    await expect(db.query("UPDATE audit_events SET action = 'batch.cancelled'")).rejects.toThrow(/immutable/);
    await expect(db.query("DELETE FROM audit_events")).rejects.toThrow(/append-only/);
  });

  it("never stores raw account IDs anywhere in the database", async () => {
    for (const table of ["transaction_facts", "ingestion_rows", "ingestion_batches", "audit_events", "risk_assessments"]) {
      const { rows: dump } = await db.query(`SELECT row_to_json(t)::text AS t FROM ${table} t`);
      const text = dump.map((row) => String(row.t)).join("\n");
      expect(text, table).not.toContain("ACC-SECRET-1");
      expect(text, table).not.toContain("API-ACCOUNT-RAW");
      expect(text, table).not.toContain("ACCT-0001");
    }
  });

  it("does not expose pseudonyms or internal fields in row responses", async () => {
    const list = await (await batchesGET(apiRequest("/api/batches", { cookie: alice }))).json();
    const text = JSON.stringify(await rows(alice, list.items[0].id));
    expect(text).not.toContain("hmac1:");
    expect(text).not.toContain("lease_token");
  });
});

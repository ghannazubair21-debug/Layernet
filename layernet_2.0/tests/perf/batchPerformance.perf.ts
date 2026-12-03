/**
 * Bulk ingestion performance measurements (npm run test:perf).
 *
 * Runs the complete workflow — upload (parse, validate, stage), confirmation,
 * chunked processing with the engine, status reads — against a FILE-BACKED
 * PGlite database in a temporary directory, with deterministic SYNTHETIC
 * fixtures (tests/support/fixtures.ts). Every number printed is measured on
 * the machine that runs this file; none is estimated.
 *
 * This is the local embedded-database environment only. It is not a
 * measurement of a hosted deployment (Vercel functions + Neon), which has
 * different latency and time limits.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as signUpPOST } from "@/app/api/auth/sign-up/route";
import { POST as batchesPOST } from "@/app/api/batches/route";
import { GET as batchGET } from "@/app/api/batches/[id]/route";
import { POST as confirmPOST } from "@/app/api/batches/[id]/confirm/route";
import { GET as rowsGET } from "@/app/api/batches/[id]/rows/route";
import { setDatabaseForTests } from "@/lib/server/db";
import type { Database } from "@/lib/server/db/database";
import { migrationsDir, wrapPglite } from "@/lib/server/db/embedded";
import { applyMigrations, loadMigrations } from "@/lib/server/db/migrator.mjs";
import { runBatch, type FailureInjector } from "@/lib/server/ingestion/engine";
import { setBatchSchedulerForTests } from "@/lib/server/ingestion/scheduler";
import { apiRequest, cookieFrom } from "../support/http";
import { syntheticTransactions, toCsv } from "../support/fixtures";

let pg: PGlite;
let dataDir = "";
let db: Database;
let queries = 0;
const results: Record<string, unknown>[] = [];
const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Counts every statement, including those inside transactions. */
function counting(inner: Database): Database {
  return {
    query: (text, values) => {
      queries += 1;
      return inner.query(text, values);
    },
    exec: (sql) => inner.exec(sql),
    transaction: (fn) => inner.transaction((tx) => fn(counting(tx))),
  };
}

/** Samples resident memory every 25 ms while `fn` runs. */
async function withPeakMemory<T>(fn: () => Promise<T>): Promise<{ value: T; peakRssMb: number; peakHeapMb: number }> {
  let rss = process.memoryUsage().rss;
  let heap = process.memoryUsage().heapUsed;
  const timer = setInterval(() => {
    const usage = process.memoryUsage();
    rss = Math.max(rss, usage.rss);
    heap = Math.max(heap, usage.heapUsed);
  }, 25);
  try {
    const value = await fn();
    const usage = process.memoryUsage();
    return { value, peakRssMb: Math.round(Math.max(rss, usage.rss) / 1048576), peakHeapMb: Math.round(Math.max(heap, usage.heapUsed) / 1048576) };
  } finally {
    clearInterval(timer);
  }
}

const ms = (start: number) => Math.round(performance.now() - start);

async function signUp(email: string) {
  const response = await signUpPOST(apiRequest("/api/auth/sign-up", { method: "POST", body: { displayName: "perf", email, password: "perf-pass-2026" } }));
  expect(response.status).toBe(201);
  return cookieFrom(response);
}

type Scenario = { label: string; accounts: number; perAccount: number; seed: number; injector?: FailureInjector };

async function measure(scenario: Scenario) {
  const total = scenario.accounts * scenario.perAccount;
  const cookie = await signUp(`perf-${scenario.label}@example.test`);
  const csv = toCsv(syntheticTransactions(scenario.accounts, scenario.perAccount, scenario.seed, `PERF${scenario.label}`));

  queries = 0;
  let start = performance.now();
  const upload = await batchesPOST(apiRequest("/api/batches", {
    method: "POST",
    rawBody: csv,
    cookie,
    headers: { "content-type": "text/csv", "x-file-name": `perf-${scenario.label}.csv` },
  }));
  const uploadMs = ms(start);
  const uploadQueries = queries;
  expect(upload.status).toBe(201);
  const { batch } = await upload.json();
  expect(batch.counts.pending).toBe(total);

  start = performance.now();
  const confirmed = await confirmPOST(apiRequest(`/api/batches/${batch.id}/confirm`, { method: "POST", cookie }), params(batch.id));
  const confirmMs = ms(start);
  expect(confirmed.status).toBe(200);

  queries = 0;
  let runs = 0;
  let chunks = 0;
  let rowByRowChunks = 0;
  start = performance.now();
  const processing = await withPeakMemory(async () => {
    for (;;) {
      runs += 1;
      if (runs > 500) throw new Error("batch did not finish");
      const outcome = await runBatch(db, batch.id, {
        failureInjector: scenario.injector,
        onChunk: (info) => {
          chunks += 1;
          if (info.mode === "row-by-row") rowByRowChunks += 1;
        },
      });
      if (outcome.acquired && outcome.finished) return outcome;
    }
  });
  const processMs = ms(start);
  const processQueries = queries;

  // Status read latency once the batch is complete (median of 5).
  const reads: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const t = performance.now();
    const response = await batchGET(apiRequest(`/api/batches/${batch.id}`, { cookie }), params(batch.id));
    reads.push(performance.now() - t);
    expect(response.status).toBe(200);
  }
  reads.sort((a, b) => a - b);
  const final = await (await batchGET(apiRequest(`/api/batches/${batch.id}`, { cookie }), params(batch.id))).json();

  const t = performance.now();
  const page = await rowsGET(apiRequest(`/api/batches/${batch.id}/rows?sort=priority&limit=50`, { cookie }), params(batch.id));
  const priorityPageMs = ms(t);
  expect(page.status).toBe(200);

  const { rows: stored } = await db.query(
    `SELECT count(*)::int AS facts,
            (SELECT count(*)::int FROM risk_assessments a JOIN ingestion_rows r ON r.transaction_id = a.transaction_id WHERE r.batch_id = $1) AS assessments,
            (SELECT coalesce(max(attempts), 0)::int FROM ingestion_rows WHERE batch_id = $1) AS max_attempts,
            (SELECT count(*)::int FROM ingestion_rows WHERE batch_id = $1 AND attempts > 1) AS retried_rows
       FROM ingestion_rows WHERE batch_id = $1 AND transaction_id IS NOT NULL`,
    [batch.id],
  );

  const result = {
    scenario: scenario.label,
    rows: total,
    accounts: scenario.accounts,
    csvKb: Math.round(Buffer.byteLength(csv) / 1024),
    uploadMs,
    uploadQueries,
    confirmMs,
    processMs,
    rowsPerSecond: Math.round(total / (processMs / 1000)),
    engineRuns: runs,
    chunks,
    rowByRowChunks,
    processQueries,
    statusReadMedianMs: Math.round(reads[2]),
    priorityPageMs,
    peakRssMb: processing.peakRssMb,
    peakHeapMb: processing.peakHeapMb,
    finalStatus: final.batch.status,
    processed: final.batch.counts.processed,
    failed: final.batch.counts.failed,
    facts: Number(stored[0].facts),
    assessments: Number(stored[0].assessments),
    retriedRows: Number(stored[0].retried_rows),
    maxAttempts: Number(stored[0].max_attempts),
  };
  results.push(result);
  console.log(`[perf] ${JSON.stringify(result)}`);
  return result;
}

beforeAll(async () => {
  process.env.LAYERNET_PSEUDONYM_KEY = "perf-pseudonym-key-0123456789-abcdefghijklmnop";
  dataDir = await mkdtemp(join(tmpdir(), "layernet-perf-"));
  pg = await PGlite.create(dataDir);
  await applyMigrations(wrapPglite(pg), await loadMigrations(migrationsDir()));
  db = counting(wrapPglite(pg));
  setDatabaseForTests(db);
  setBatchSchedulerForTests(() => undefined);
});

afterAll(async () => {
  setBatchSchedulerForTests(null);
  setDatabaseForTests(null);
  await pg?.close();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
  console.log(`[perf] environment ${JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, database: "PGlite 0.6.1, file-backed (temporary directory)" })}`);
  console.table(results);
});

describe("complete workflow at 100, 1,000 and 10,000 rows (file-backed PGlite)", () => {
  for (const scenario of [
    { label: "100", accounts: 10, perAccount: 10, seed: 101 },
    { label: "1000", accounts: 20, perAccount: 50, seed: 1001 },
    { label: "10000", accounts: 100, perAccount: 100, seed: 10001 },
  ] satisfies Scenario[]) {
    it(`${scenario.label} rows: every row processed exactly once`, async () => {
      const result = await measure(scenario);
      expect(result.finalStatus).toBe("completed");
      expect(result.processed).toBe(result.rows);
      expect(result.failed).toBe(0);
      expect(result.facts).toBe(result.rows);
      expect(result.assessments).toBe(result.rows);
    });
  }

  it("1,000 rows with deterministic transient failures: retried, nothing duplicated", async () => {
    // Every 40th row fails on its first attempt only.
    const result = await measure({ label: "1000-retry", accounts: 20, perAccount: 50, seed: 1002, injector: (row, attempt) => row % 40 === 0 && attempt === 1 });
    expect(result.finalStatus).toBe("completed");
    expect(result.processed).toBe(1000);
    expect(result.failed).toBe(0);
    expect(result.facts).toBe(1000);
    expect(result.assessments).toBe(1000);
    expect(result.retriedRows).toBe(25);
    expect(result.rowByRowChunks).toBeGreaterThan(0);
  });
});

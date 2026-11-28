// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { Database } from "@/lib/server/db/database";
import { createWorkspace, listAssessments, UnstorableAmountError, upsertUserByIdentity } from "@/lib/server/db/repository";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { ingestManualTransaction, pseudonymize } from "../ingest";

let db: Database;
let pg: PGlite;
let context: { workspaceId: string; userId: string };
const KEY = "k".repeat(32);
const NOW = new Date("2026-11-28T12:00:00.000Z");

beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
  await db.exec("SET ROLE layernet_app");
  const user = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: "ingest", displayName: "Ingest" });
  const workspace = await createWorkspace(db, { name: "Ingest" });
  context = { workspaceId: workspace.id, userId: user.id };
});
afterAll(async () => {
  await pg.close();
});

const input = (overrides: Record<string, unknown> = {}) => ({
  sourceTransactionId: `TX-${randomUUID()}`,
  eventTime: "2026-11-28T03:15:00+05:00",
  amount: 12500.5,
  currency: "PKR",
  type: "Withdrawal",
  channel: "Web",
  location: "Lahore",
  ...overrides,
});

describe("ingestManualTransaction", () => {
  it("stores the fact exactly and a server-computed primary assessment", async () => {
    const raw = input();
    const result = await ingestManualTransaction(db, context, raw, { pseudonymKey: KEY, now: NOW });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.fact).toMatchObject({
      amount: 12500.5, currency: "PKR", eventTime: "2026-11-27T22:15:00.000Z", provenance: { kind: "manual-entry", enteredBy: context.userId },
    });
    const expected = analyzeTransaction({ ...raw, transactionId: raw.sourceTransactionId, timestamp: "2026-11-27T22:15:00.000Z" });
    expect(result.assessment).toMatchObject({
      mode: "primary", score: expected.riskScore, decision: expected.decision, scoreSemantics: "uncalibrated-heuristic",
      calibrationRef: null, legacyImport: false, assessor: { kind: "rules" },
    });
    expect(result.assessment.inputSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reports a repeated source id as a duplicate and writes nothing more", async () => {
    const raw = input();
    const first = await ingestManualTransaction(db, context, raw, { now: NOW });
    const second = await ingestManualTransaction(db, context, { ...raw, amount: 1 }, { now: NOW });
    if (first.status !== "created") throw new Error("expected created");
    expect(second).toEqual({ status: "duplicate", existingId: first.fact.id });
    expect(await listAssessments(db, context.workspaceId, first.fact.id)).toHaveLength(1);
  });

  it("pseudonymizes account and device references and never stores the raw value", async () => {
    const result = await ingestManualTransaction(db, context, input({ accountRef: "ACC-RAW-123", deviceRef: "DEV-RAW-9" }), { pseudonymKey: KEY });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.fact.accountRef).toBe(pseudonymize("account", "ACC-RAW-123", KEY));
    expect(result.fact.deviceRef).toBe(pseudonymize("device", "DEV-RAW-9", KEY));
    expect(result.fact.accountRef).not.toBe(pseudonymize("account", "ACC-RAW-123", "x".repeat(32)));
    const leaked = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE to_jsonb(transaction_facts)::text LIKE '%RAW-%'");
    expect(leaked.rows[0].n).toBe(0);
  });

  it("drops references (and says so) when no pseudonymization key is configured", async () => {
    const result = await ingestManualTransaction(db, context, input({ accountRef: "ACC-1" }), { pseudonymKey: "" });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.fact.accountRef).toBeNull();
    expect(result.notices).toEqual(["The account reference was not stored: pseudonymization is not configured on this server."]);
  });

  it.each([
    ["a client-supplied score", { riskScore: 0 }],
    ["a missing currency", { currency: undefined }],
    ["a lower-case currency", { currency: "usd" }],
    ["a time without an offset", { eventTime: "2026-11-28T10:00:00" }],
    ["a negative amount", { amount: -1 }],
  ])("rejects %s", async (_label, overrides) => {
    await expect(ingestManualTransaction(db, context, input(overrides))).rejects.toThrow();
  });

  it("refuses an amount that would be rounded, writing nothing", async () => {
    const raw = input({ amount: 1.23456 });
    await expect(ingestManualTransaction(db, context, raw)).rejects.toBeInstanceOf(UnstorableAmountError);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id = $1", [raw.sourceTransactionId]);
    expect(rows[0].n).toBe(0);
  });
});

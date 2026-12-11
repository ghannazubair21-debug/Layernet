// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/server/db/database";
import { createWorkspace, listAssessments, UnstorableAmountError, upsertUserByIdentity } from "@/lib/server/db/repository";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { loadTestModel, UNAVAILABLE_MODEL } from "@/lib/server/ml/__tests__/testModel";
import { ingestManualTransaction, pseudonymize } from "../ingest";

const MODEL = loadTestModel();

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
  it("stores the fact and no assessment when the transaction is outside the model's contract", async () => {
    const raw = input();
    const result = await ingestManualTransaction(db, context, raw, { pseudonymKey: KEY, now: NOW, model: MODEL });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.fact).toMatchObject({
      amount: 12500.5, currency: "PKR", eventTime: "2026-11-27T22:15:00.000Z", provenance: { kind: "manual-entry", enteredBy: context.userId },
    });
    expect(result.assessment).toBeNull();
    expect(result.model.status).toBe("unavailable");
    if (result.model.status === "unavailable") {
      expect(result.model.reasons.join(" ")).toMatch(/only scores USD/);
      expect(result.model.reasons.join(" ")).toMatch(/no Withdrawal transactions/);
    }
    expect(await listAssessments(db, context.workspaceId, result.fact.id)).toHaveLength(0);
  });

  it("returns 'unavailable' (and writes no assessment) when no model is deployed — no rules fallback", async () => {
    const result = await ingestManualTransaction(db, context, input({ currency: "USD", type: "Purchase", accountRef: "A-1" }), { pseudonymKey: KEY, now: NOW, model: UNAVAILABLE_MODEL });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.assessment).toBeNull();
    expect(result.model).toEqual({ status: "unavailable", modelVersion: null, reasons: ["No trained model is deployed on this server."] });
  });

  it("requires an account reference for the history model", async () => {
    const result = await ingestManualTransaction(db, context, input({ currency: "USD", type: "Purchase" }), { pseudonymKey: KEY, now: NOW, model: MODEL });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.assessment).toBeNull();
    if (result.model.status === "unavailable") expect(result.model.reasons[0]).toMatch(/needs an account reference/);
  });

  it("scores an eligible transaction with the model, using the account's strictly earlier history", async () => {
    const account = `ACC-${randomUUID()}`;
    const eligible = (time: string, amount: number, extra: Record<string, unknown> = {}) =>
      input({ currency: "USD", type: "Purchase", accountRef: account, eventTime: time, amount, ...extra });
    const first = await ingestManualTransaction(db, context, eligible("2026-11-01T10:00:00Z", 20), { pseudonymKey: KEY, now: NOW, model: MODEL });
    await ingestManualTransaction(db, context, eligible("2026-11-02T10:00:00Z", 35, { channel: "POS" }), { pseudonymKey: KEY, now: NOW, model: MODEL });
    await ingestManualTransaction(db, context, eligible("2026-11-02T11:00:00Z", 5, { currency: "PKR" }), { pseudonymKey: KEY, now: NOW, model: MODEL });
    // A later transaction must not appear in an earlier one's history.
    await ingestManualTransaction(db, context, eligible("2026-11-05T10:00:00Z", 999), { pseudonymKey: KEY, now: NOW, model: MODEL });
    const result = await ingestManualTransaction(db, context, eligible("2026-11-03T02:00:00Z", 450), { pseudonymKey: KEY, now: NOW, model: MODEL });
    if (first.status !== "created" || result.status !== "created" || !result.assessment) throw new Error("expected a scored record");
    expect(first.assessment?.explanation?.historyUsed).toBe(0);
    const assessment = result.assessment;
    expect(assessment).toMatchObject({
      mode: "primary", legacyImport: false, scoreSemantics: "uncalibrated-model-score", calibrationRef: null,
      scoreScale: { min: 0, max: 1 }, featureSchemaVersion: "layernet.account-sequence.v1",
      assessor: { kind: "model", family: "temporal-transformer", modelVersion: "test-fixture-untrained-v1" },
    });
    if (assessment.assessor.kind !== "model" || !MODEL.ok) throw new Error("expected model assessor");
    expect(assessment.assessor.artifactSha256).toBe(MODEL.model.artifactSha256);
    expect(assessment.inputSha256).toMatch(/^[0-9a-f]{64}$/);
    const explanation = assessment.explanation!;
    expect(explanation.historyAvailable).toBe(3);
    expect(explanation.historyUsed).toBe(2);
    expect(explanation.history.map((item) => item.amount)).toEqual([20, 35]);
    expect(explanation.historyExcluded).toEqual([{ reason: expect.stringMatching(/PKR is not converted/), count: 1 }]);
    expect(explanation.efficiencyGap).toBeLessThan(1e-9);
    expect(assessment.score).toBeGreaterThanOrEqual(0);
    expect(assessment.score).toBeLessThanOrEqual(1);
    const stored = await listAssessments(db, context.workspaceId, result.fact.id);
    expect(stored).toHaveLength(1);
    expect(stored[0].explanation).toEqual(explanation);
  });

  it("the database refuses a new (non-imported) rules assessment", async () => {
    const result = await ingestManualTransaction(db, context, input(), { now: NOW, model: MODEL });
    if (result.status !== "created") throw new Error("expected created");
    await expect(db.query(
      `INSERT INTO risk_assessments (id, workspace_id, transaction_id, assessor_kind, assessor, mode, feature_schema_version,
         input_sha256, score, score_min, score_max, score_semantics, decision, assessed_at, legacy_import)
       VALUES ($1, $2, $3, 'rules', '{"kind":"rules","name":"x","version":"1.1"}', 'primary', 'x', $4, 1, 0, 100,
         'uncalibrated-heuristic', 'Clear', now(), false)`,
      [randomUUID(), context.workspaceId, result.fact.id, "a".repeat(64)],
    )).rejects.toThrow(/risk_assessments_no_new_rules/);
  });

  it("reports a repeated source id as a duplicate and writes nothing more", async () => {
    const raw = input();
    const eligible = { ...raw, currency: "USD", type: "Purchase", accountRef: "dup" };
    const first = await ingestManualTransaction(db, context, eligible, { pseudonymKey: KEY, now: NOW, model: MODEL });
    const second = await ingestManualTransaction(db, context, { ...eligible, amount: 1 }, { pseudonymKey: KEY, now: NOW, model: MODEL });
    if (first.status !== "created") throw new Error("expected created");
    expect(second).toEqual({ status: "duplicate", existingId: first.fact.id });
    expect(await listAssessments(db, context.workspaceId, first.fact.id)).toHaveLength(1);
  });

  it("pseudonymizes account and device references and never stores the raw value", async () => {
    const result = await ingestManualTransaction(db, context, input({ accountRef: "ACC-RAW-123", deviceRef: "DEV-RAW-9" }), { pseudonymKey: KEY, model: MODEL });
    if (result.status !== "created") throw new Error("expected created");
    expect(result.fact.accountRef).toBe(pseudonymize("account", "ACC-RAW-123", KEY));
    expect(result.fact.deviceRef).toBe(pseudonymize("device", "DEV-RAW-9", KEY));
    expect(result.fact.accountRef).not.toBe(pseudonymize("account", "ACC-RAW-123", "x".repeat(32)));
    const leaked = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE to_jsonb(transaction_facts)::text LIKE '%RAW-%'");
    expect(leaked.rows[0].n).toBe(0);
  });

  it("drops references (and says so) when no pseudonymization key is configured", async () => {
    const result = await ingestManualTransaction(db, context, input({ accountRef: "ACC-1" }), { pseudonymKey: "", model: MODEL });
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
    await expect(ingestManualTransaction(db, context, input(overrides), { model: MODEL })).rejects.toThrow();
  });

  it("refuses an amount that would be rounded, writing nothing", async () => {
    const raw = input({ amount: 1.23456 });
    await expect(ingestManualTransaction(db, context, raw, { model: MODEL })).rejects.toBeInstanceOf(UnstorableAmountError);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE source_transaction_id = $1", [raw.sourceTransactionId]);
    expect(rows[0].n).toBe(0);
  });
});

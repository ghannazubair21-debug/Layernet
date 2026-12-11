// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/server/db/database";
import { createWorkspace, listAssessments, upsertUserByIdentity } from "@/lib/server/db/repository";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { loadTestModel } from "@/lib/server/ml/__tests__/testModel";
import { pseudonymize } from "../ingest";
import { ImportRequestError, MAX_IMPORT_RECORDS, importLegacyRecords } from "../legacyImport";

let db: Database;
let pg: PGlite;
let context: { workspaceId: string; userId: string };
const KEY = "k".repeat(32);
const NOW = new Date("2026-11-29T12:00:00.000Z");

beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
  await db.exec("SET ROLE layernet_app");
  const user = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: "importer", displayName: "Importer" });
  const workspace = await createWorkspace(db, { name: "Import" });
  context = { workspaceId: workspace.id, userId: user.id };
});
afterAll(async () => {
  await pg.close();
});

/** A record exactly as lib/transactionStorage.ts writes it. */
const local = (overrides: Record<string, unknown> = {}) => ({
  transactionId: `LOCAL-${randomUUID()}`,
  amount: 2500,
  type: "Transfer",
  timestamp: "2026-11-20T09:30:00.000Z",
  riskScore: 64,
  risk: "Medium",
  status: "Reviewed",
  location: "Karachi",
  channel: "Mobile",
  ...overrides,
});

const facts = async (sourceId: string) =>
  (await db.query("SELECT * FROM transaction_facts WHERE workspace_id = $1 AND source_transaction_id = $2", [context.workspaceId, sourceId])).rows;

describe("importLegacyRecords", () => {
  it("keeps the legacy rules score and appends a newer model assessment for eligible records", async () => {
    const account = `ACC-${randomUUID()}`;
    const older = local({ currency: "USD", type: "Purchase", channel: "Web", accountId: account, timestamp: "2026-11-18T09:00:00.000Z" });
    const newer = local({ currency: "USD", type: "Purchase", channel: "POS", accountId: account, timestamp: "2026-11-19T09:00:00.000Z" });
    const ineligible = local({ currency: "PKR", accountId: account });
    const outcome = await importLegacyRecords(db, context, [newer, ineligible, older], { pseudonymKey: KEY, now: NOW, model: loadTestModel() });
    expect(outcome).toMatchObject({ imported: 3, modelScored: 2 });
    expect(outcome.modelUnavailable).toHaveLength(1);
    expect(outcome.modelUnavailable[0].reason).toMatch(/PKR is not converted/);

    const [fact] = await facts(newer.transactionId);
    const assessments = await listAssessments(db, context.workspaceId, String(fact.id));
    expect(assessments.map((a) => a.assessor.kind)).toEqual(["model", "rules"]);
    expect(assessments[1]).toMatchObject({ score: 64, legacyImport: true, explanation: null });
    expect(assessments[0]).toMatchObject({ legacyImport: false, mode: "primary", scoreScale: { min: 0, max: 1 } });
    // The newer record was scored with the older one as history, regardless of request order.
    expect(assessments[0].explanation?.history.map((h) => h.sourceTransactionId)).toEqual([older.transactionId]);
    expect(Date.parse(assessments[0].recordedAt)).toBeGreaterThan(Date.parse(assessments[1].recordedAt));
  });

  it("imports with honest legacy provenance, null currency when unknown, and one audit event", async () => {
    const a = local();
    const b = local({ currency: "USD", status: "Flagged", riskScore: 91, risk: "High" });
    const outcome = await importLegacyRecords(db, context, [a, b], { pseudonymKey: KEY, now: NOW });
    expect(outcome).toMatchObject({ received: 2, imported: 2, duplicates: [], rejected: [], referencesDropped: 0 });

    const [fa] = await facts(a.transactionId);
    expect(fa.currency).toBeNull();
    expect(fa.provenance).toMatchObject({ kind: "legacy-local-import", importedBy: context.userId, importBatchId: outcome.importBatchId });
    const [assessment] = await listAssessments(db, context.workspaceId, String(fa.id));
    expect(assessment).toMatchObject({
      score: 64, decision: "Review", legacyImport: true, assessedAt: null, inputSha256: null,
      assessor: { version: "unrecorded-legacy" }, scoreSemantics: "uncalibrated-heuristic",
    });
    expect((await facts(b.transactionId))[0].currency).toBe("USD");

    const audit = await db.query("SELECT * FROM audit_events WHERE target_id = $1", [outcome.importBatchId]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ action: "data.imported", target_type: "import_batch", actor_user_id: context.userId });
    expect(audit.rows[0].details).toMatchObject({ received: 2, imported: 2, duplicates: 0, rejected: 0 });
  });

  it("pseudonymizes account and device ids (including the old deviceInfo shape) and never stores them raw", async () => {
    const rec = local({ accountId: "ACC-LEGACY-RAW", deviceInfo: { id: "DEV-LEGACY-RAW", type: "phone" } });
    await importLegacyRecords(db, context, [rec], { pseudonymKey: KEY });
    const [fact] = await facts(rec.transactionId);
    expect(fact.account_ref).toBe(pseudonymize("account", "ACC-LEGACY-RAW", KEY));
    expect(fact.device_ref).toBe(pseudonymize("device", "DEV-LEGACY-RAW", KEY));
    const leaked = await db.query("SELECT count(*)::int AS n FROM transaction_facts WHERE to_jsonb(transaction_facts)::text LIKE '%LEGACY-RAW%'");
    expect(leaked.rows[0].n).toBe(0);
  });

  it("drops references without a key and counts them", async () => {
    const rec = local({ accountId: "ACC-X", deviceId: "DEV-X" });
    const outcome = await importLegacyRecords(db, context, [rec], { pseudonymKey: "" });
    expect(outcome.referencesDropped).toBe(2);
    const [fact] = await facts(rec.transactionId);
    expect([fact.account_ref, fact.device_ref]).toEqual([null, null]);
  });

  it("skips duplicates (existing and within the batch) and rejects unreadable records with reasons", async () => {
    const existing = local();
    await importLegacyRecords(db, context, [existing], { now: NOW });
    const fresh = local();
    const outcome = await importLegacyRecords(db, context, [
      existing,
      fresh,
      { ...fresh, amount: 1 },
      { transactionId: "BROKEN", amount: "lots" },
      local({ amount: 1.23456 }),
    ], { now: NOW });
    expect(outcome.imported).toBe(1);
    expect(outcome.duplicates).toEqual([existing.transactionId, fresh.transactionId]);
    expect(outcome.rejected.map((r) => [r.index, r.sourceTransactionId])).toEqual([[3, "BROKEN"], [4, expect.any(String)]]);
    expect(Number((await facts(fresh.transactionId))[0].amount)).toBe(2500); // first one kept, never overwritten
  });

  it("writes nothing at all if the batch fails part-way", async () => {
    const rec = local();
    const failing: Database = {
      ...db,
      transaction: (fn) => db.transaction(async (tx) => {
        await fn(tx);
        throw new Error("simulated failure before commit");
      }),
    };
    await expect(importLegacyRecords(failing, context, [rec])).rejects.toThrow("simulated failure");
    expect(await facts(rec.transactionId)).toHaveLength(0);
  });

  it("refuses empty and oversized batches", async () => {
    await expect(importLegacyRecords(db, context, [])).rejects.toBeInstanceOf(ImportRequestError);
    await expect(importLegacyRecords(db, context, Array.from({ length: MAX_IMPORT_RECORDS + 1 }, () => local()))).rejects.toBeInstanceOf(ImportRequestError);
  });
});

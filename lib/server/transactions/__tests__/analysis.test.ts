// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/server/db/database";
import { createWorkspace, upsertUserByIdentity } from "@/lib/server/db/repository";
import { createMigratedTestDatabase } from "@/lib/server/db/__tests__/testDatabase";
import { explainRecordedTransaction } from "../analysis";
import { ingestManualTransaction } from "../ingest";

let db: Database;
let pg: PGlite;
const KEY = "a".repeat(32);

beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
  await db.exec("SET ROLE layernet_app");
});
afterAll(async () => {
  await pg.close();
});

async function newWorkspace() {
  const user = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: randomUUID(), displayName: "U" });
  const workspace = await createWorkspace(db, { name: "W" });
  return { workspaceId: workspace.id, userId: user.id };
}

async function record(context: { workspaceId: string; userId: string }, overrides: Record<string, unknown>) {
  const result = await ingestManualTransaction(db, context, {
    sourceTransactionId: `TX-${randomUUID()}`, eventTime: "2026-11-28T10:00:00Z", amount: 100, currency: "PKR",
    type: "Purchase", channel: "Web", location: "Lahore", ...overrides,
  }, { pseudonymKey: KEY });
  if (result.status !== "created") throw new Error("expected created");
  return result;
}

describe("explainRecordedTransaction", () => {
  it("builds the baseline from earlier transactions of the same pseudonymized account only", async () => {
    const context = await newWorkspace();
    await record(context, { accountRef: "ACC-1", eventTime: "2026-11-28T08:00:00Z", amount: 100 });
    await record(context, { accountRef: "ACC-1", eventTime: "2026-11-28T09:00:00Z", amount: 300, location: "Karachi" });
    await record(context, { accountRef: "ACC-2", eventTime: "2026-11-28T09:30:00Z", amount: 9999 });
    await record(context, { accountRef: "ACC-1", eventTime: "2026-11-28T11:00:00Z", amount: 5 }); // later: excluded
    const { fact, assessment } = await record(context, { accountRef: "ACC-1", eventTime: "2026-11-28T10:00:00Z", amount: 5000 });

    const analysis = await explainRecordedTransaction(db, fact);
    expect(analysis.riskScore).toBe(assessment.score);
    expect(analysis.decision).toBe(assessment.decision);
    expect(analysis.behavioralBaseline).toMatchObject({ historicalTransactionCount: 2, averageAmount: 200, accountId: fact.accountRef });
    expect(analysis.behavioralBaseline.accountId).toMatch(/^hmac1:/);
    expect(analysis.features.transactionsLastHour).toBe(1);
  });

  it("never reads another workspace's history, and has no history without an account", async () => {
    const mine = await newWorkspace();
    const theirs = await newWorkspace();
    await record(theirs, { accountRef: "SHARED-ACC", eventTime: "2026-11-28T08:00:00Z" });
    const { fact } = await record(mine, { accountRef: "SHARED-ACC" });
    expect((await explainRecordedTransaction(db, fact)).behavioralBaseline.historicalTransactionCount).toBe(0);

    const { fact: anonymous } = await record(mine, {});
    expect((await explainRecordedTransaction(db, anonymous)).behavioralBaseline.historicalTransactionCount).toBe(0);
  });
});

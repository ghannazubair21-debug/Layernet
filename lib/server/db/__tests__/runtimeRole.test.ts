// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../database";
import {
  appendAuditEvent,
  appendRiskAssessment,
  createWorkspace,
  grantMembership,
  insertTransactionFact,
  listRecentTransactions,
  upsertUserByIdentity,
} from "../repository";
import { createMigratedTestDatabase } from "./testDatabase";
import { acquireLease, consumeRateLimit } from "@/lib/server/limits/sharedLimiter";

/**
 * Migration 0004: the application runs as `layernet_app`, which owns nothing.
 * These tests act as that role (SET ROLE) to prove it can do everything the
 * repository needs and nothing that would bypass the append-only rules.
 */
let db: Database;
let pg: PGlite;
let factId: string;

beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
  await db.exec("SET ROLE layernet_app");
});
afterAll(async () => {
  await pg.close();
});

const PERMISSION_DENIED = /permission denied|must be owner/i;

describe("runtime role can run the application", () => {
  it("bootstraps tenancy and records facts, assessments, audit events and limits", async () => {
    const user = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: "u1", displayName: "Ada" });
    await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: "u1", displayName: "Ada L." });
    const workspace = await createWorkspace(db, { name: "Ops" });
    await grantMembership(db, { workspaceId: workspace.id, userId: user.id, role: "admin", grantedBy: user.id });
    await grantMembership(db, { workspaceId: workspace.id, userId: user.id, role: "lead", grantedBy: user.id });

    factId = randomUUID();
    const inserted = await insertTransactionFact(db, {
      id: factId, workspaceId: workspace.id, sourceTransactionId: "TX-1", eventTime: "2026-11-28T10:00:00.000Z",
      amount: 12.5, currency: "PKR", type: "Transfer", accountRef: null, channel: "Web", location: null, deviceRef: null,
      provenance: { kind: "manual-entry", enteredBy: user.id }, ingestedAt: "2026-11-28T10:00:01.000Z",
    });
    expect(inserted.status).toBe("inserted");
    await appendRiskAssessment(db, {
      id: randomUUID(), workspaceId: workspace.id, transactionId: factId,
      assessor: { kind: "rules", name: "LayerNet rules baseline", version: "1.1" }, mode: "primary",
      featureSchemaVersion: "layernet.rules-input.v1", inputSha256: "a".repeat(64), score: 20,
      scoreScale: { min: 0, max: 100 }, scoreSemantics: "uncalibrated-heuristic", calibrationRef: null, threshold: null,
      decision: "Clear", factors: ["x"], limitations: [], assessedAt: "2026-11-28T10:00:01.000Z",
      recordedAt: "2026-11-28T10:00:02.000Z", legacyImport: true, // rules rows are historical imports only
    });
    await appendAuditEvent(db, {
      workspaceId: workspace.id, actorUserId: user.id, action: "data.exported", targetType: "workspace", targetId: null, details: {},
    });
    expect(await listRecentTransactions(db, workspace.id)).toHaveLength(1);

    const rate = await consumeRateLimit(db, "role-check", { name: "r", limit: 1, windowSeconds: 60 }, new Date(), () => 0);
    expect(rate.allowed).toBe(true);
    const lease = await acquireLease(db, "role-check", "h", { name: "l", maxConcurrent: 1, ttlSeconds: 30 });
    expect(lease.acquired).toBe(true);
    if (lease.acquired) await lease.release();
  });
});

describe("runtime role cannot bypass append-only protection", () => {
  it.each([
    ["update a fact", () => `UPDATE transaction_facts SET amount = 1 WHERE id = '${factId}'`],
    ["delete a fact", () => `DELETE FROM transaction_facts WHERE id = '${factId}'`],
    ["truncate facts", () => "TRUNCATE transaction_facts"],
    ["update an assessment", () => "UPDATE risk_assessments SET score = 0"],
    ["delete audit events", () => "DELETE FROM audit_events"],
    ["disable the immutability trigger", () => "ALTER TABLE transaction_facts DISABLE TRIGGER transaction_facts_no_update"],
    ["drop a table", () => "DROP TABLE audit_events"],
    ["create a table", () => "CREATE TABLE sneaky (id int)"],
    ["change a user's identity", () => "UPDATE users SET subject = 'someone-else'"],
    ["disable a user", () => "UPDATE users SET disabled_at = now()"],
    ["rewrite migration history", () => "DELETE FROM schema_migrations"],
    ["edit case history", () => "UPDATE case_events SET payload = '{}'::jsonb"],
    ["open the audited delete path", () => "ALTER TABLE risk_assessments DISABLE TRIGGER ALL"],
  ])("cannot %s", async (_label, sql) => {
    await expect(db.exec(sql())).rejects.toThrow(PERMISSION_DENIED);
  });

  it("owns no table and holds no other role or special attribute", async () => {
    const owned = await db.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tableowner = 'layernet_app'",
    );
    expect(owned.rows[0].n).toBe(0);
    // (SET ROLE back to a superuser would succeed in this test only because the
    // *session* user is a superuser; the real login role is not, so check membership.)
    const role = await db.query(
      `SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolcanlogin,
              (SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS memberships
       FROM pg_roles r WHERE rolname = 'layernet_app'`,
    );
    expect(role.rows[0]).toEqual({
      rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, rolcanlogin: false, memberships: 0,
    });
  });
});

describe("grants cover the schema", () => {
  it("gives the runtime role access to every application table (a new table without grants fails here)", async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `SELECT c.relname AS table_name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations'
         AND NOT has_table_privilege('layernet_app', c.oid, 'SELECT')`,
    );
    expect(rows.map((r) => r.table_name)).toEqual([]);
  });
});

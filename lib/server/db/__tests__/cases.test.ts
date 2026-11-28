// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../database";
import { applyCaseChange, getCase, listCases, openCase, type Actor } from "../cases";
import { createWorkspace, grantMembership, insertTransactionFact, upsertUserByIdentity } from "../repository";
import { createMigratedTestDatabase } from "./testDatabase";

let db: Database;
let pg: PGlite;
beforeAll(async () => {
  ({ db, pg } = await createMigratedTestDatabase());
  await db.exec("SET ROLE layernet_app"); // exercise the runtime role's grants too
});
afterAll(async () => {
  await pg.close();
});

async function workspaceWithTransactions(count: number) {
  const user = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: randomUUID(), displayName: "Analyst" });
  const workspace = await createWorkspace(db, { name: "Cases" });
  await grantMembership(db, { workspaceId: workspace.id, userId: user.id, role: "lead", grantedBy: user.id });
  const transactionIds: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = randomUUID();
    await insertTransactionFact(db, {
      id, workspaceId: workspace.id, sourceTransactionId: `TX-${i}`, eventTime: "2026-11-28T10:00:00.000Z", amount: 10 + i,
      currency: "USD", type: "Transfer", accountRef: null, channel: null, location: null, deviceRef: null,
      provenance: { kind: "manual-entry", enteredBy: user.id }, ingestedAt: "2026-11-28T10:00:01.000Z",
    });
    transactionIds.push(id);
  }
  const actor: Actor = { workspaceId: workspace.id, actorUserId: user.id };
  return { user, workspace, transactionIds, actor };
}

describe("opening a case", () => {
  it("links the transactions and records the opening in history, in order", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(2);
    const detail = await openCase(db, actor, { title: "Card testing burst", transactionIds });
    expect(detail.case).toMatchObject({ status: "open", disposition: null, closedAt: null, transactionIds });
    expect(detail.events.map((e) => e.type)).toEqual(["case_opened", "transaction_linked", "transaction_linked"]);
  });

  it("refuses a transaction from another workspace as not found", async () => {
    const mine = await workspaceWithTransactions(1);
    const theirs = await workspaceWithTransactions(1);
    await expect(openCase(db, mine.actor, { title: "x", transactionIds: theirs.transactionIds })).rejects.toMatchObject({ status: 422 });
    expect(await listCases(db, mine.workspace.id)).toHaveLength(0);
  });

  it("is invisible from another workspace", async () => {
    const a = await workspaceWithTransactions(1);
    const b = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, a.actor, { title: "A only", transactionIds: a.transactionIds });
    expect(await getCase(db, b.workspace.id, opened.id)).toBeNull();
    await expect(applyCaseChange(db, b.actor, opened.id, { kind: "comment", body: "hi" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("case workflow", () => {
  it("moves through review, closes with a disposition, and keeps history when reopened", async () => {
    const { actor, transactionIds, user } = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, actor, { title: "Review me", transactionIds });
    await applyCaseChange(db, actor, opened.id, { kind: "assign", assigneeUserId: user.id });
    await applyCaseChange(db, actor, opened.id, { kind: "status", to: "in_review" });
    await applyCaseChange(db, actor, opened.id, { kind: "comment", body: "Matches a known pattern." });
    const closed = await applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "confirmed_fraud", rationale: "Confirmed with the bank." });
    expect(closed.case).toMatchObject({ status: "closed", disposition: "confirmed_fraud" });
    expect(closed.case.closedAt).not.toBeNull();

    const reopened = await applyCaseChange(db, actor, opened.id, { kind: "status", to: "in_review" });
    expect(reopened.case).toMatchObject({ status: "in_review", disposition: null, closedAt: null });
    expect(reopened.events.map((e) => e.type)).toEqual([
      "case_opened", "transaction_linked", "assignee_changed", "status_changed", "comment_added", "case_closed", "status_changed",
    ]);
    const closing = reopened.events.find((e) => e.type === "case_closed");
    expect(closing).toMatchObject({ disposition: "confirmed_fraud", rationale: "Confirmed with the bank." });
  });

  it.each([
    ["escalated → open", ["escalated"], "open"],
    ["open → open", [], "open"],
  ] as const)("refuses an invalid transition (%s)", async (_label, path, to) => {
    const { actor, transactionIds } = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds });
    for (const step of path) await applyCaseChange(db, actor, opened.id, { kind: "status", to: step });
    await expect(applyCaseChange(db, actor, opened.id, { kind: "status", to })).rejects.toMatchObject({ status: 409 });
  });

  it("refuses to close a case twice", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds });
    await applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "not_fraud", rationale: "Customer confirmed." });
    await expect(
      applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "confirmed_fraud", rationale: "Changed my mind." }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await getCase(db, actor.workspaceId, opened.id))!.case.disposition).toBe("not_fraud");
  });

  it("only assigns workspace members", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(1);
    const outsider = await upsertUserByIdentity(db, { issuer: "https://issuer.example.test", subject: randomUUID(), displayName: "Out" });
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds });
    await expect(applyCaseChange(db, actor, opened.id, { kind: "assign", assigneeUserId: outsider.id })).rejects.toMatchObject({ status: 422 });
  });

  it("links and unlinks transactions but always keeps one", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(2);
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds: [transactionIds[0]] });
    await applyCaseChange(db, actor, opened.id, { kind: "link", transactionId: transactionIds[1] });
    await expect(applyCaseChange(db, actor, opened.id, { kind: "link", transactionId: transactionIds[1] })).rejects.toMatchObject({ status: 409 });
    const after = await applyCaseChange(db, actor, opened.id, { kind: "unlink", transactionId: transactionIds[0], reason: "Unrelated." });
    expect(after.case.transactionIds).toEqual([transactionIds[1]]);
    await expect(
      applyCaseChange(db, actor, opened.id, { kind: "unlink", transactionId: transactionIds[1], reason: "x" }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("lets only one of two simultaneous closes win", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds });
    const results = await Promise.allSettled([
      applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "not_fraud", rationale: "a" }),
      applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "confirmed_fraud", rationale: "b" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const detail = (await getCase(db, actor.workspaceId, opened.id))!;
    expect(detail.events.filter((e) => e.type === "case_closed")).toHaveLength(1);
  });

  it("checks status-dependent permission against the locked row, writing nothing on refusal", async () => {
    const { actor, transactionIds } = await workspaceWithTransactions(1);
    const { case: opened } = await openCase(db, actor, { title: "t", transactionIds });
    // Closed after a caller might have read it as open: the check must see "closed".
    await applyCaseChange(db, actor, opened.id, { kind: "close", disposition: "not_fraud", rationale: "Done." });
    const seen: string[] = [];
    const refuseReopen = (status: string) => {
      seen.push(status);
      if (status === "closed") throw new Error("reopen needs case.close");
    };
    await expect(
      applyCaseChange(db, actor, opened.id, { kind: "status", to: "in_review" }, { authorize: refuseReopen }),
    ).rejects.toThrow("reopen needs case.close");
    expect(seen).toEqual(["closed"]);
    const detail = (await getCase(db, actor.workspaceId, opened.id))!;
    expect(detail.case.status).toBe("closed");
    expect(detail.events.at(-1)!.type).toBe("case_closed");
  });

  it("lists cases newest first and filters by status", async () => {
    const { actor, transactionIds, workspace } = await workspaceWithTransactions(1);
    const first = await openCase(db, actor, { title: "first", transactionIds }, new Date("2026-11-28T09:00:00.000Z"));
    await openCase(db, actor, { title: "second", transactionIds }, new Date("2026-11-28T10:00:00.000Z"));
    await applyCaseChange(db, actor, first.case.id, { kind: "status", to: "escalated" });
    expect((await listCases(db, workspace.id)).map((c) => c.title)).toEqual(["second", "first"]);
    expect((await listCases(db, workspace.id, { status: "escalated" })).map((c) => c.title)).toEqual(["first"]);
  });
});

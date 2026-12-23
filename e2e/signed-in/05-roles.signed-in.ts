import { api, expect, open, openCase, saveTransaction, test, transactionInput, unique, userIdOf, type Role } from "./helpers";

type Member = Exclude<Role, "outsider">;
const ROLES: Member[] = ["viewer", "analyst", "lead", "admin"];

/** What each role may do, from lib/domain/contracts.ts (D3). */
const ALLOWED: Record<string, Member[]> = {
  "save a transaction": ["analyst", "lead", "admin"],
  "upload rows": ["analyst", "lead", "admin"],
  "open a case": ["analyst", "lead", "admin"],
  comment: ["analyst", "lead", "admin"],
  "move status": ["analyst", "lead", "admin"],
  link: ["analyst", "lead", "admin"],
  assign: ["lead", "admin"],
  close: ["lead", "admin"],
  reopen: ["lead", "admin"],
};

for (const role of ROLES) {
  test(`${role}: the server allows exactly what the role may do`, async ({ as }) => {
    const lead = await as("lead");
    const first = await saveTransaction(lead);
    const second = await saveTransaction(lead);
    const caseId = await openCase(lead, unique("Role"), [first.recordId]);
    const page = await as(role);
    const events = `/api/cases/${caseId}/events`;

    const me = await api(page, "GET", "/api/workspace");
    expect(me.body.me).toMatchObject({ role, userId: userIdOf(role) });
    for (const path of ["/api/transactions", `/api/transactions/${first.recordId}`, "/api/review-queue", "/api/cases", `/api/cases/${caseId}`]) {
      expect.soft((await api(page, "GET", path)).status, path).toBe(200);
    }

    const attempts: [string, () => Promise<{ status: number }>][] = [
      ["save a transaction", () => api(page, "POST", "/api/transactions", transactionInput(unique("TX-ROLE")))],
      ["upload rows", () => api(page, "POST", "/api/transactions/upload", { records: [transactionInput(unique("UP-ROLE"))] })],
      ["open a case", () => api(page, "POST", "/api/cases", { title: unique("Role case"), transactionIds: [first.recordId] })],
      ["comment", () => api(page, "POST", events, { kind: "comment", body: "note" })],
      ["move status", () => api(page, "POST", events, { kind: "status", to: "in_review" })],
      ["link", () => api(page, "POST", events, { kind: "link", transactionId: second.recordId })],
      ["assign", () => api(page, "POST", events, { kind: "assign", assigneeUserId: userIdOf("analyst") })],
      ["close", () => api(page, "POST", events, { kind: "close", disposition: "not_fraud", rationale: "checked" })],
    ];
    for (const [name, attempt] of attempts) {
      const { status } = await attempt();
      if (ALLOWED[name].includes(role)) expect.soft([200, 201], `${role} ${name}`).toContain(status);
      else expect.soft(status, `${role} ${name}`).toBe(403);
    }
    // Reopening needs a closed case, whoever closed it.
    await api(lead, "POST", events, { kind: "close", disposition: "not_fraud", rationale: "checked" });
    const reopen = await api(page, "POST", events, { kind: "status", to: "in_review" });
    expect.soft(reopen.status, `${role} reopen`).toBe(ALLOWED.reopen.includes(role) ? 200 : 403);

    // A refused request leaves no trace in the history.
    const history = (await api(page, "GET", `/api/cases/${caseId}`)).body.events as Array<{ actorUserId: string }>;
    const mine = history.filter((event) => event.actorUserId === userIdOf(role)).length;
    if (role === "viewer") expect(mine).toBe(0);
    else expect(mine).toBeGreaterThan(0);
  });
}

test("each role sees only the controls it can use", async ({ as }) => {
  const lead = await as("lead");
  const saved = await saveTransaction(lead);
  const caseId = await openCase(lead, unique("Controls"), [saved.recordId]);
  const visible: Record<Member, Record<string, boolean>> = {
    viewer: { "Post comment": false, "Move to In review": false, "Save assignee": false, "Close case": false, Ask: false },
    analyst: { "Post comment": true, "Move to In review": true, "Save assignee": false, "Close case": false, Ask: true },
    lead: { "Post comment": true, "Move to In review": true, "Save assignee": true, "Close case": true, Ask: true },
    admin: { "Post comment": true, "Move to In review": true, "Save assignee": true, "Close case": true, Ask: true },
  };
  for (const role of ROLES) {
    const page = await as(role);
    await open(page, `/cases/${caseId}`);
    await expect(page.getByRole("heading", { level: 2, name: "Status" }).or(page.getByText("Status", { exact: true }).first()).first()).toBeVisible();
    const note = page.getByText("Your role (viewer) can read cases but not change them.");
    if (role === "viewer") await expect(note).toBeVisible();
    else await expect(page.getByRole("button", { name: "Post comment" })).toBeVisible();
    for (const [name, shown] of Object.entries(visible[role])) {
      await expect.soft(page.getByRole("button", { name, exact: true }), `${role}: ${name}`).toHaveCount(shown ? 1 : 0);
    }
    await open(page, "/cases");
    await expect(page.getByRole("link", { name: /Controls-/ }).first()).toBeVisible();
    await expect.soft(page.getByRole("button", { name: "New case" }), `${role}: New case`).toHaveCount(role === "viewer" ? 0 : 1);
    await page.context().close();
  }
});

test("a viewer who tries to save a transaction is told why, and nothing is saved", async ({ as }) => {
  const page = await as("viewer");
  const id = unique("TX-VIEWER");
  await open(page, "/analysis");
  await page.getByLabel("Transaction ID").fill(id);
  await page.getByLabel("Account ID").fill("ACC-VIEWER-1");
  await page.getByLabel("Amount").fill("10");
  await page.getByLabel("Location").fill("Lahore, PK");
  await page.getByLabel("Date and time").fill("2026-01-15T12:00");
  await page.getByRole("button", { name: "Analyze Transaction" }).click();
  await expect(page.getByText("Your role in this workspace does not allow this action.")).toBeVisible();
  expect(JSON.stringify((await api(page, "GET", "/api/transactions?limit=500")).body)).not.toContain(id);
});

test("no role can edit or delete a record or a history entry", async ({ as }) => {
  const page = await as("admin");
  const saved = await saveTransaction(page);
  const caseId = await openCase(page, unique("Fixed"), [saved.recordId]);
  const statuses = await page.evaluate(async (paths) => {
    const results: number[] = [];
    for (const path of paths) for (const method of ["PUT", "PATCH", "DELETE"]) results.push((await fetch(path, { method })).status);
    return results;
  }, [`/api/transactions/${saved.recordId}`, "/api/transactions", `/api/cases/${caseId}`, `/api/cases/${caseId}/events`]);
  expect(new Set(statuses)).toEqual(new Set([405]));
});

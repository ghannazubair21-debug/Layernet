import { api, expect, open, openCase, saveTransaction, secondWorkspaceId, sharedWorkspaceId, test, transactionInput, unique, userIdOf } from "./helpers";

test("a first sign-in creates a private workspace that shows nothing from another one", async ({ as }) => {
  const lead = await as("lead");
  const theirs = await saveTransaction(lead);
  const title = unique("Private");
  await openCase(lead, title, [theirs.recordId]);

  const outsider = await as("outsider");
  const me = await api(outsider, "GET", "/api/workspace");
  expect(me.status).toBe(200);
  expect(me.body.workspace.id).not.toBe(sharedWorkspaceId());
  expect(me.body.me.role).toBe("admin");
  expect(me.body.members).toHaveLength(1);
  expect(JSON.stringify(me.body)).not.toMatch(/E2E (Viewer|Analyst|Lead|Admin)/);
  // Signing in again does not create a second workspace.
  expect((await api(outsider, "GET", "/api/workspace")).body.workspace.id).toBe(me.body.workspace.id);

  for (const path of ["/history", "/cases", "/dashboard", "/analytics"]) {
    await open(outsider, path);
    await expect(outsider.getByRole("main")).toBeVisible();
    await expect(outsider.getByText(theirs.id)).toHaveCount(0);
    await expect(outsider.getByText(title)).toHaveCount(0);
  }
});

test("another workspace's records and cases are 404 to read and cannot be changed", async ({ as }) => {
  const lead = await as("lead");
  const theirs = await saveTransaction(lead);
  const caseId = await openCase(lead, unique("Guarded"), [theirs.recordId]);
  const before = (await api(lead, "GET", `/api/cases/${caseId}`)).body;

  const outsider = await as("outsider");
  const own = await saveTransaction(outsider);
  expect((await api(outsider, "GET", `/api/transactions/${theirs.recordId}`)).status).toBe(404);
  expect((await api(outsider, "GET", `/api/cases/${caseId}`)).status).toBe(404);
  // A real id in another workspace answers exactly like an id that does not exist.
  const missing = await api(outsider, "GET", "/api/cases/00000000-0000-4000-8000-000000000000");
  expect((await api(outsider, "GET", `/api/cases/${caseId}`)).body).toEqual(missing.body);

  const attempts = [
    { kind: "comment", body: "hello" },
    { kind: "status", to: "in_review" },
    { kind: "assign", assigneeUserId: userIdOf("lead") },
    { kind: "close", disposition: "not_fraud", rationale: "x" },
    { kind: "link", transactionId: own.recordId },
    { kind: "unlink", transactionId: theirs.recordId, reason: "x" },
  ];
  for (const attempt of attempts) {
    expect.soft((await api(outsider, "POST", `/api/cases/${caseId}/events`, attempt)).status, attempt.kind).toBe(404);
  }
  expect((await api(lead, "GET", `/api/cases/${caseId}`)).body).toEqual(before);

  await open(outsider, `/cases/${caseId}`);
  await expect(outsider.getByText("Case not found")).toBeVisible();
});

test("nothing from another workspace can be pulled into an own case", async ({ as }) => {
  const lead = await as("lead");
  const theirs = await saveTransaction(lead);
  const outsider = await as("outsider");
  const own = await saveTransaction(outsider);
  expect((await api(outsider, "POST", "/api/cases", { title: unique("Steal"), transactionIds: [theirs.recordId] })).status).toBe(422);
  const caseId = await openCase(outsider, unique("Own"), [own.recordId]);
  expect((await api(outsider, "POST", `/api/cases/${caseId}/events`, { kind: "link", transactionId: theirs.recordId })).status).toBe(422);
  expect((await api(outsider, "POST", `/api/cases/${caseId}/events`, { kind: "assign", assigneeUserId: userIdOf("lead") })).status).toBe(422);
  // And the other way round: a member of the shared workspace cannot see the outsider's case.
  expect((await api(lead, "GET", `/api/cases/${caseId}`)).status).toBe(404);
});

test("asking for another workspace by id is refused on every route", async ({ as }) => {
  const outsider = await as("outsider");
  const asShared = { "x-layernet-workspace": sharedWorkspaceId() };
  for (const path of ["/api/workspace", "/api/transactions", "/api/cases", "/api/chat"]) {
    expect.soft((await api(outsider, "GET", path, undefined, asShared)).status, path).toBe(404);
  }
  expect((await api(outsider, "POST", "/api/transactions", transactionInput(unique("TX-FOREIGN")), asShared)).status).toBe(404);
  expect((await api(outsider, "POST", "/api/imports/legacy", { records: [] }, asShared)).status).toBe(404);
  expect((await api(outsider, "GET", "/api/workspace", undefined, { "x-layernet-workspace": "' OR 1=1 --" })).status).toBe(400);
  const lead = await as("lead");
  expect((await api(lead, "GET", "/api/workspace", undefined, asShared)).status).toBe(200);
});

test("the same transaction id can exist in two workspaces without meeting", async ({ as }) => {
  const id = unique("TX-SAME");
  const lead = await as("lead");
  const outsider = await as("outsider");
  const a = await api(lead, "POST", "/api/transactions", transactionInput(id, { amount: 111 }));
  const b = await api(outsider, "POST", "/api/transactions", transactionInput(id, { amount: 222 }));
  expect([a.status, b.status]).toEqual([201, 201]);
  expect((await api(lead, "GET", `/api/transactions/${a.body.fact.id}`)).body.fact.amount).toBe(111);
  expect((await api(outsider, "GET", `/api/transactions/${b.body.fact.id}`)).body.fact.amount).toBe(222);
});

test("the workspace switcher moves a member between their workspaces and nothing crosses over", async ({ as }) => {
  const lead = await as("lead");
  const theirs = await saveTransaction(lead);
  const listed = await api(lead, "GET", "/api/workspaces");
  expect(listed.status).toBe(200);
  expect(listed.body.defaultWorkspaceId).toBe(sharedWorkspaceId());
  expect(listed.body.workspaces.map((entry: { id: string; role: string }) => [entry.id, entry.role])).toEqual([
    [sharedWorkspaceId(), "lead"],
    [secondWorkspaceId(), "viewer"],
  ]);

  const theirRow = () => lead.getByRole("button", { name: `View details for ${theirs.id}` });
  await open(lead, "/history");
  await expect(theirRow()).toBeVisible();
  const workspace = lead.getByLabel("Workspace");
  await expect(workspace).toHaveValue(sharedWorkspaceId());

  // Every workspace-scoped request after the switch names the second workspace.
  const scoped: string[] = [];
  lead.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/") && !request.url().includes("/api/workspaces")) {
      scoped.push(request.headers()["x-layernet-workspace"] ?? "none");
    }
  });
  await workspace.selectOption(secondWorkspaceId());
  await Promise.all([lead.waitForEvent("load"), lead.getByRole("button", { name: "Switch" }).click()]);
  await lead.waitForLoadState("networkidle");
  await expect(lead.getByLabel("Workspace")).toHaveValue(secondWorkspaceId());
  await expect(theirRow()).toHaveCount(0);
  expect(scoped.length).toBeGreaterThan(0);
  expect(new Set(scoped)).toEqual(new Set([secondWorkspaceId()]));

  // The role follows the workspace: a viewer there cannot record a transaction.
  const asSecond = { "x-layernet-workspace": secondWorkspaceId() };
  expect((await api(lead, "GET", "/api/workspace", undefined, asSecond)).body.me.role).toBe("viewer");
  expect((await api(lead, "POST", "/api/transactions", transactionInput(unique("TX-VIEWER")), asSecond)).status).toBe(403);

  // Back to the default workspace: its records return.
  await lead.getByLabel("Workspace").selectOption(sharedWorkspaceId());
  await Promise.all([lead.waitForEvent("load"), lead.getByRole("button", { name: "Switch" }).click()]);
  await lead.waitForLoadState("networkidle");
  await expect(theirRow()).toBeVisible();
});

test("a selected workspace that is not the user's falls back to the default with a notice", async ({ as }) => {
  const outsider = await as("outsider");
  await open(outsider, "/");
  await outsider.evaluate((id) => window.sessionStorage.setItem("layernet-workspace", id), sharedWorkspaceId());
  await outsider.reload();
  await expect(outsider.getByRole("status").filter({ hasText: "no longer available to you" })).toBeVisible({ timeout: 30_000 });
  expect(await outsider.evaluate(() => window.sessionStorage.getItem("layernet-workspace"))).toBeNull();
  // One workspace: no selector.
  await expect(outsider.getByLabel("Workspace")).toHaveCount(0);
});

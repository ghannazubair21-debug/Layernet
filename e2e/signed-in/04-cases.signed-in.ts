import { api, expect, open, openCase, saveTransaction, test, unique } from "./helpers";

test("the whole life of a case, as a lead, with a correct and permanent history", async ({ as }) => {
  const page = await as("lead");
  const first = await saveTransaction(page);
  const second = await saveTransaction(page);
  const title = unique("Case");

  // Create, with validation first.
  await open(page, "/cases");
  await page.getByRole("button", { name: "New case" }).click();
  await page.getByRole("button", { name: "Open case" }).click();
  await expect(page.getByText("Enter a title for the case.")).toBeVisible();
  await expect(page.getByText("Select at least one transaction.")).toBeVisible();
  await expect(page.getByLabel("Case title")).toBeFocused();
  await page.getByLabel("Case title").fill(title);
  await page.getByRole("checkbox", { name: new RegExp(first.id) }).check();
  await page.getByRole("button", { name: "Open case" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page).toHaveURL(/\/cases\/[0-9a-f-]{36}$/);
  const caseId = page.url().split("/").pop()!;
  const history = page.getByRole("list").filter({ hasText: "opened the case" });
  await expect(page.getByText("Transactions (1)")).toBeVisible();

  // Link, then unlink with a required reason.
  await page.getByRole("combobox", { name: "Link another transaction" }).selectOption(second.recordId);
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText("Transactions (2)")).toBeVisible();
  await expect(history).toContainText(`You linked ${second.id}`);
  const secondItem = page.getByRole("listitem").filter({ hasText: second.id }).filter({ has: page.getByRole("button", { name: "Remove" }) });
  await secondItem.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Remove from case" }).click();
  await expect(page.getByText("Give a reason. It is kept in the case history.")).toBeVisible();
  await page.getByLabel("Reason for removing").fill("Linked by mistake");
  await page.getByRole("button", { name: "Remove from case" }).click();
  await expect(page.getByText("Transactions (1)")).toBeVisible();
  await expect(history).toContainText("Reason: Linked by mistake");

  // Comment: markup is shown as text, never run.
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Write a comment before posting.")).toBeVisible();
  await page.getByRole("textbox", { name: "Comment" }).fill("Called the customer <img src=x onerror=window.__xss=1>");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(history).toContainText("Called the customer <img src=x onerror=window.__xss=1>");
  expect(await page.evaluate(() => "__xss" in window)).toBe(false);

  // Assign and move.
  await page.getByLabel("Assignee").selectOption({ label: "E2E Analyst · analyst" });
  await page.getByRole("button", { name: "Save assignee" }).click();
  await expect(history).toContainText("You assigned the case to E2E Analyst");
  await page.getByRole("button", { name: "Move to In review" }).click();
  await expect(history).toContainText("moved the case from Open to In review");
  await page.getByRole("button", { name: "Move to Escalated" }).click();
  await expect(history).toContainText("moved the case from In review to Escalated");

  // Close (validated), reload, reopen.
  await page.getByRole("button", { name: "Close case" }).click();
  await expect(page.getByText("Choose a conclusion.")).toBeVisible();
  await page.getByLabel("Conclusion").selectOption("inconclusive");
  await page.getByLabel("Rationale").fill("Not enough evidence");
  await page.getByRole("button", { name: "Close case" }).click();
  await expect(history).toContainText("closed the case as Inconclusive");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save assignee" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close case" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reopen (In review)" }).click();
  await expect(history).toContainText("reopened the case (In review)");

  const detail = await api(page, "GET", `/api/cases/${caseId}`);
  expect(detail.body.case).toMatchObject({ status: "in_review", disposition: null, transactionIds: [first.recordId] });
  expect(detail.body.events.map((event: { type: string }) => event.type)).toEqual([
    "case_opened", "transaction_linked", "transaction_linked", "transaction_unlinked", "comment_added", "assignee_changed",
    "status_changed", "status_changed", "case_closed", "status_changed",
  ]);
  const times = detail.body.events.map((event: { occurredAt: string }) => Date.parse(event.occurredAt));
  expect(times).toEqual([...times].sort((a, b) => a - b));

  // The list shows it, and the status filter works.
  await open(page, "/cases");
  await page.getByRole("button", { name: "In review", exact: true }).click();
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await page.getByRole("button", { name: "Closed", exact: true }).click();
  await expect(page.getByRole("link", { name: new RegExp(title) })).toHaveCount(0);
});

test("a case can be started from a saved record in History", async ({ as }) => {
  const page = await as("analyst");
  const saved = await saveTransaction(page);
  await open(page, "/history");
  await page.getByRole("button", { name: `View details for ${saved.id}` }).first().click();
  await page.getByRole("link", { name: "Open a case for this transaction" }).click();
  await expect(page.getByRole("checkbox", { name: new RegExp(saved.id) })).toBeChecked();
  const title = unique("From history");
  await page.getByLabel("Case title").fill(title);
  await page.getByRole("button", { name: "Open case" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText(saved.id).first()).toBeVisible();
});

test("changes another member makes appear, with their name", async ({ as }) => {
  const analyst = await as("analyst");
  const saved = await saveTransaction(analyst);
  const caseId = await openCase(analyst, unique("Shared"), [saved.recordId]);
  expect((await api(analyst, "POST", `/api/cases/${caseId}/events`, { kind: "comment", body: "First look done" })).status).toBe(200);
  const lead = await as("lead");
  await open(lead, `/cases/${caseId}`);
  await expect(lead.getByRole("list").filter({ hasText: "First look done" }).getByText("E2E Analyst").first()).toBeVisible();
});

test("the server keeps case rules even when the buttons are bypassed", async ({ as }) => {
  const page = await as("lead");
  const first = await saveTransaction(page);
  const second = await saveTransaction(page);
  const caseId = await openCase(page, unique("Rules"), [first.recordId]);
  const change = (body: unknown) => api(page, "POST", `/api/cases/${caseId}/events`, body);
  expect((await change({ kind: "link", transactionId: first.recordId })).status).toBe(409);
  expect((await change({ kind: "unlink", transactionId: first.recordId, reason: "last one" })).status).toBe(409);
  expect((await change({ kind: "unlink", transactionId: second.recordId, reason: "not linked" })).status).toBe(404);
  expect((await change({ kind: "status", to: "open" })).status).toBe(409);
  expect((await change({ kind: "status", to: "closed" })).status).toBe(422);
  expect((await change({ kind: "comment", body: "   " })).status).toBe(422);
  expect((await change({ kind: "close", disposition: "confirmed_fraud", rationale: "Checked" })).status).toBe(200);
  expect((await change({ kind: "link", transactionId: second.recordId })).status).toBe(409);
  expect((await change({ kind: "assign", assigneeUserId: null })).status).toBe(409);
  // Opening also records the first link; refused changes add nothing.
  const events = (await api(page, "GET", `/api/cases/${caseId}`)).body.events as Array<{ type: string }>;
  expect(events.map((event) => event.type)).toEqual(["case_opened", "transaction_linked", "case_closed"]);
});

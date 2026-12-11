import { api, expect, open, test, transactionInput, unique } from "./helpers";

// Same input as e2e/analysis-flow.spec.ts: a Mobile Withdrawal is outside the
// model's input contract, so it is recorded without a score (never rules).
const TIMESTAMP = "2026-01-15T12:00";

async function fillAnalysis(page: import("@playwright/test").Page, id: string) {
  await page.getByLabel("Transaction ID").fill(id);
  await page.getByLabel("Account / User ID (optional)").fill("ACC-RAW-778899");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("Transaction Type").selectOption("Withdrawal");
  await page.getByLabel("Location").fill("Lagos, NG");
  await page.getByLabel("Channel").selectOption("Mobile");
  await page.getByLabel("Device ID (optional)").fill("DEV-RAW-112233");
  await page.getByLabel("Timestamp").fill(TIMESTAMP);
  await page.getByRole("button", { name: "Analyze Transaction" }).click();
}

test("a transaction is scored on the server, saved, and still in History after a reload; a duplicate is refused", async ({ as }) => {
  const page = await as("analyst");
  const id = unique("TX-UI");
  await open(page, "/analysis");
  await fillAnalysis(page, id);
  await expect(page.getByText("Transaction saved to your workspace without a model score (see why above).")).toBeVisible();
  await expect(page.getByText("Model score unavailable — no risk score was produced.")).toBeVisible();
  // Nothing is kept in the browser for a signed-in user.
  expect(await page.evaluate(() => localStorage.getItem("layernet-transactions"))).toBeNull();

  await open(page, "/history");
  await page.reload();
  const row = page.getByRole("button", { name: `View details for ${id}` }).first();
  await expect(row).toBeVisible();
  await row.click();
  const details = page.getByRole("dialog", { name: `Details for ${id}` });
  await expect(details.getByText("Model score unavailable — no risk score was produced.")).toBeVisible();
  await expect(details.getByText(/Pseudonymised/).first()).toBeVisible();
  await expect(details).not.toContainText("ACC-RAW-778899");
  await expect(details).not.toContainText("DEV-RAW-112233");

  // Raw references are not stored anywhere the API can return.
  const list = await api(page, "GET", "/api/transactions?limit=500");
  expect(JSON.stringify(list.body)).not.toMatch(/ACC-RAW-778899|DEV-RAW-112233/);
  const saved = list.body.items.filter((item: { fact: { sourceTransactionId: string } }) => item.fact.sourceTransactionId === id);
  expect(saved).toHaveLength(1);
  expect(saved[0].fact.accountRef).toMatch(/^hmac1:[0-9a-f]{64}$/);

  await open(page, "/analysis");
  await fillAnalysis(page, id);
  await expect(page.getByText("This transaction ID is already saved in this workspace. Saved records are never overwritten.")).toBeVisible();
  await expect(page.getByLabel("Transaction ID")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Transaction ID")).toBeFocused();
});

test("a duplicate keeps the first record unchanged, even when two saves race", async ({ as }) => {
  const page = await as("analyst");
  await open(page, "/");
  const id = unique("TX-DUP");
  const results = await Promise.all([1, 2, 3].map((n) => api(page, "POST", "/api/transactions", transactionInput(id, { amount: n * 100 }))));
  expect(results.map((result) => result.status).sort()).toEqual([201, 409, 409]);
  const winner = results.find((result) => result.status === 201)!.body.fact;
  for (const loser of results.filter((result) => result.status === 409)) expect(loser.body.existingId).toBe(winner.id);
  const stored = await api(page, "GET", `/api/transactions/${winner.id}`);
  expect(stored.body.fact.amount).toBe(winner.amount);
  // At most one assessment: one model score, or none when the model could not score it.
  expect(stored.body.assessments.length).toBeLessThanOrEqual(1);
});

test("the server ignores nothing it should refuse: client scores, bad input, other origins", async ({ as }) => {
  const page = await as("analyst");
  const withScore = await api(page, "POST", "/api/transactions", transactionInput(unique("TX-BAD"), { riskScore: 1, decision: "Clear" }));
  expect(withScore.status).toBe(422);
  expect((await api(page, "POST", "/api/transactions", transactionInput(unique("TX-BAD"), { amount: -1 }))).status).toBe(422);
  expect((await api(page, "POST", "/api/transactions", transactionInput(unique("TX-BAD"), { currency: "dollars" }))).status).toBe(422);
  expect((await api(page, "GET", "/api/transactions?limit=9999")).status).toBe(400);

  const token = await page.evaluate(() => window.Clerk?.session?.getToken({ skipCache: true }));
  const crossSite = await page.request.post("/api/transactions", {
    data: transactionInput(unique("TX-XSITE")),
    headers: { origin: "https://evil.example.invalid", "sec-fetch-site": "cross-site", authorization: `Bearer ${token}` },
  });
  // Clerk or the app's own origin guard may refuse first; either way nothing is saved.
  expect([401, 403]).toContain(crossSite.status());
});

test("everyone in the workspace sees the same saved record", async ({ as }) => {
  const analyst = await as("analyst");
  const id = unique("TX-SHARED");
  expect((await api(analyst, "POST", "/api/transactions", transactionInput(id))).status).toBe(201);
  for (const role of ["viewer", "lead", "admin"] as const) {
    const page = await as(role);
    await open(page, "/history");
    await expect(page.getByRole("button", { name: `View details for ${id}` }).first()).toBeVisible();
    await page.context().close();
  }
});

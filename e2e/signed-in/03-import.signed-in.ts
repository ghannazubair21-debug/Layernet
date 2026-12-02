import type { Page } from "@playwright/test";
import { api, expect, open, test, unique } from "./helpers";

const KEY = "layernet-transactions";

function localHistory() {
  return [unique("LEGACY"), unique("LEGACY")].map((transactionId, index) => ({
    transactionId,
    accountId: "ACC-LEGACY-RAW",
    amount: 250 + index,
    type: "Purchase",
    timestamp: "2025-11-02T10:00:00.000Z",
    riskScore: 37,
    risk: "Low",
    status: "Cleared",
    location: "Lahore, PK",
    channel: "Web",
    ...(index === 0 ? { currency: "PKR" } : {}),
  }));
}

/** Seeds this browser's old history, then opens Settings while counting import calls. */
async function openSettingsWith(page: Page, records: unknown[]) {
  await open(page, "/");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [KEY, JSON.stringify(records)] as const);
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/imports/")) calls.push(request.method());
  });
  await open(page, "/settings");
  await expect(page.getByText(`${records.length} record(s) from before sign-in are saved only in this browser.`)).toBeVisible();
  return calls;
}

test("import happens only when asked, keeps the saved scores, and adds nothing the second time", async ({ as }) => {
  const page = await as("admin");
  const records = localHistory();
  const ids = records.map((record) => record.transactionId);
  const calls = await openSettingsWith(page, records);
  expect(calls).toEqual([]);

  await page.getByRole("button", { name: "Review import" }).click();
  await expect(page.getByText("1 have no recorded currency and will be imported as currency unknown.")).toBeVisible();
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(calls).toEqual([]);

  await page.getByRole("button", { name: "Review import" }).click();
  await page.getByRole("button", { name: "Import 2 record(s)" }).click();
  await expect(page.getByText("Imported 2, skipped 0 already saved, rejected 0.")).toBeVisible();

  const list = await api(page, "GET", "/api/transactions?limit=500");
  const mine = list.body.items.filter((item: { fact: { sourceTransactionId: string } }) => ids.includes(item.fact.sourceTransactionId));
  expect(mine).toHaveLength(2);
  for (const item of mine) {
    expect(item.fact.provenance.kind).toBe("legacy-local-import");
    expect(item.fact.accountRef).toMatch(/^hmac1:/);
    expect(item.latestPrimaryAssessment).toMatchObject({ score: 37, legacyImport: true });
  }
  expect(mine.map((item: { fact: { currency: string | null } }) => item.fact.currency).sort()).toEqual(["PKR", null].sort());
  expect(JSON.stringify(list.body)).not.toContain("ACC-LEGACY-RAW");

  // The browser copy is untouched, and a second import adds nothing.
  expect(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), KEY)) ?? "null")).toEqual(records);
  await open(page, "/settings");
  await page.getByRole("button", { name: "Review import" }).click();
  await expect(page.getByText("2 appear to be saved in your workspace already and will be skipped, not overwritten.")).toBeVisible();
  await page.getByRole("button", { name: "Import 2 record(s)" }).click();
  await expect(page.getByText("Imported 0, skipped 2 already saved, rejected 0.")).toBeVisible();
  const again = await api(page, "GET", "/api/transactions?limit=500");
  expect(again.body.items).toHaveLength(list.body.items.length);
});

test("only an admin can import; others are refused and nothing is saved", async ({ as }) => {
  for (const role of ["viewer", "analyst", "lead"] as const) {
    const page = await as(role);
    const records = localHistory();
    const refused = await api(page, "POST", "/api/imports/legacy", { records });
    expect.soft(refused.status, role).toBe(403);
    const list = await api(page, "GET", "/api/transactions?limit=500");
    expect.soft(JSON.stringify(list.body), role).not.toContain(records[0].transactionId);
    await page.context().close();
  }
  const page = await as("lead");
  await openSettingsWith(page, localHistory());
  await page.getByRole("button", { name: "Review import" }).click();
  await page.getByRole("button", { name: "Import 2 record(s)" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Your role in this workspace does not allow this action." })).toBeVisible();
  await expect(page.getByText("Imported 0, skipped 0 already saved, rejected 0.")).toBeVisible();
});

test("a damaged record is left out and never hides the readable ones", async ({ as }) => {
  const page = await as("admin");
  const good = localHistory();
  await open(page, "/");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [KEY, JSON.stringify([...good, { broken: true }])] as const);
  await open(page, "/settings");
  await expect(page.getByText("1 damaged record(s) cannot be imported and are left as they are.")).toBeVisible();
  await page.getByRole("button", { name: "Review import" }).click();
  await page.getByRole("button", { name: "Import 2 record(s)" }).click();
  await expect(page.getByText("Imported 2, skipped 0 already saved, rejected 0.")).toBeVisible();
});

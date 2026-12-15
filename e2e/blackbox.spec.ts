import { expect, test, type Page } from "@playwright/test";

/**
 * Black-box tests: the application is driven only through its pages, as a user would,
 * with equivalence classes and boundary values for the Analysis form, a scored
 * happy path, hostile input, search and persistence. Runs on the dev server in its
 * browser-local test mode; the real model scores through /api/model/score.
 * External AI is blocked, so no provider request or cost occurs.
 */

async function gotoReady(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

interface Entry {
  id: string;
  amount: string;
  location?: string;
  currency?: string;
  type?: string;
  channel?: string;
  account?: string;
  timestamp?: string;
}

async function fillForm(page: Page, entry: Entry) {
  await page.getByLabel("Transaction ID").fill(entry.id);
  await expect(page.getByLabel("Transaction ID")).toHaveValue(entry.id);
  if (entry.account !== undefined) await page.getByLabel("Account / User ID (optional)").fill(entry.account);
  await page.getByLabel("Amount").fill(entry.amount);
  if (entry.currency) await page.getByLabel("Currency").selectOption(entry.currency);
  if (entry.type) await page.getByLabel("Transaction Type").selectOption(entry.type);
  await page.getByLabel("Location").fill(entry.location ?? "Test City");
  if (entry.channel) await page.getByLabel("Channel").selectOption(entry.channel);
  await page.getByLabel("Timestamp").fill(entry.timestamp ?? "2020-07-01T10:00");
}

async function submit(page: Page) {
  await page.getByRole("button", { name: "Analyze Transaction" }).click();
}

test.beforeEach(async ({ page }) => {
  await page.route("**/*generativelanguage.googleapis.com/**", (route) => route.abort());
});

test.describe("Analysis form: equivalence classes and boundary values", () => {
  for (const [label, amount] of [
    ["zero", "0"],
    ["negative", "-5"],
    ["empty", ""],
  ] as const) {
    test(`amount ${label} is rejected with an accessible error`, async ({ page }) => {
      await gotoReady(page, "/analysis");
      await fillForm(page, { id: `TX-BB-AMT-${label}`, amount });
      await submit(page);
      await expect(page.getByLabel("Amount")).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByLabel("Amount")).toBeFocused();
      await expect(page.getByText("Amount must be a finite number greater than 0")).toBeVisible();
      await expect(page.getByText("Transaction saved to this browser's History.")).toHaveCount(0);
    });
  }

  test("the smallest valid amount (0.01) is accepted", async ({ page }) => {
    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "TX-BB-MIN", amount: "0.01" });
    await submit(page);
    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
  });

  test("whitespace-only required fields count as empty", async ({ page }) => {
    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "   ", amount: "10", location: "   " });
    await submit(page);
    await expect(page.getByText("Transaction ID is required")).toBeVisible();
    await expect(page.getByText("Location is required")).toBeVisible();
    await expect(page.getByLabel("Transaction ID")).toBeFocused();
  });

  test("fixing an error clears it on the next submit", async ({ page }) => {
    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "TX-BB-FIX", amount: "0" });
    await submit(page);
    await expect(page.getByText("Amount must be a finite number greater than 0")).toBeVisible();
    await page.getByLabel("Amount").fill("12.5");
    await submit(page);
    await expect(page.getByText("Amount must be a finite number greater than 0")).toHaveCount(0);
    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
  });
});

test.describe("Scoring through the user interface", () => {
  test("an eligible USD purchase with account history gets a model score, decision and explanation", async ({ page }) => {
    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "TX-BB-H1", amount: "25", currency: "USD", type: "Purchase", channel: "POS", account: "ACC-BB-1", timestamp: "2020-07-01T09:00" });
    await submit(page);
    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();

    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "TX-BB-SCORED", amount: "960", currency: "USD", type: "Purchase", channel: "Web", account: "ACC-BB-1", timestamp: "2020-07-02T02:40" });
    await submit(page);

    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
    await expect(page.getByText("Model score unavailable — no risk score was produced.")).toHaveCount(0);
    await expect(page.getByText(/Decision:\s*(Clear|Review|Block)/)).toBeVisible();
    const details = page.getByRole("region", { name: "Assessment details" }).or(page.locator("section[aria-label='Assessment details']"));
    await expect(details.first()).toBeVisible();
    // The earlier purchase of the same account is listed as history used by the model.
    await expect(details.first().getByText("TX-BB-H1")).toBeVisible();
  });

  test("a refund is saved but not scored, and the reason is shown", async ({ page }) => {
    await gotoReady(page, "/analysis");
    await fillForm(page, { id: "TX-BB-REFUND", amount: "40", currency: "USD", type: "Refund", channel: "Web", account: "ACC-BB-2" });
    await submit(page);
    await expect(page.getByText("Model score unavailable — no risk score was produced.")).toBeVisible();
    await expect(page.getByText(/Decision:\s*(Clear|Review|Block)/)).toHaveCount(0);
  });
});

test.describe("Hostile input", () => {
  test("HTML and script in text fields are shown as text and never executed", async ({ page }) => {
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    const id = `<img src=x onerror="window.__xss=1">`;
    const location = `<script>window.__xss=2</script>"';--`;

    await gotoReady(page, "/analysis");
    await fillForm(page, { id, amount: "15", location });
    await submit(page);
    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();

    await gotoReady(page, "/history");
    await expect(page.getByRole("table").getByText(id).first()).toBeVisible();
    await page.getByRole("button", { name: `View details for ${id}` }).first().click();
    await expect(page.getByRole("dialog").getByText(location).first()).toBeVisible();

    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await page.locator("img[src='x']").count()).toBe(0);
    expect(dialogs).toEqual([]);
  });

  test("a very long transaction ID does not break the layout", async ({ page }) => {
    const id = `TX-${"L".repeat(120)}`;
    await gotoReady(page, "/analysis");
    await fillForm(page, { id, amount: "5" });
    await submit(page);
    await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
    await gotoReady(page, "/history");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("History: search and persistence", () => {
  test("search narrows the list and records survive a reload", async ({ page }) => {
    for (const [id, location] of [
      ["TX-BB-SEARCH-ALPHA", "Lahore, PK"],
      ["TX-BB-SEARCH-BETA", "Islamabad, PK"],
    ]) {
      await gotoReady(page, "/analysis");
      await fillForm(page, { id, amount: "20", location });
      await submit(page);
      await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
    }

    await gotoReady(page, "/history");
    const search = page.getByPlaceholder("Search by transaction or location");
    await search.fill("ALPHA");
    await expect(page.getByRole("button", { name: "View details for TX-BB-SEARCH-ALPHA" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "View details for TX-BB-SEARCH-BETA" })).toHaveCount(0);

    await search.fill("islamabad");
    await expect(page.getByRole("button", { name: "View details for TX-BB-SEARCH-BETA" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "View details for TX-BB-SEARCH-ALPHA" })).toHaveCount(0);

    await search.fill("no-such-record-xyz");
    await expect(page.getByRole("button", { name: /View details for TX-BB-SEARCH/ })).toHaveCount(0);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: "View details for TX-BB-SEARCH-ALPHA" }).first()).toBeVisible();
  });
});

test("an unknown page shows a not-found response", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
});

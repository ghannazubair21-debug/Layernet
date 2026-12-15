import { test, expect } from "@playwright/test";

// A Withdrawal on Mobile is outside the model's input contract (USD Purchase on
// Web/POS), and with no deployed model nothing can be scored at all. Either
// way the page must say the model could not score it and show no score: the
// rules baseline is never used as a fallback.
const TIMESTAMP = "2026-01-15T12:00";

test("an ineligible transaction is saved without a score and the page says why", async ({ page }) => {
  let chatRequests = 0;

  await page.route("**/api/chat", async (route) => {
    chatRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ messages: [] }),
    });
  });

  await page.route("**/*generativelanguage.googleapis.com/**", async (route) => {
    await route.abort();
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome to LayerNet" })).toBeVisible();

  await page.getByRole("link", { name: "Analysis" }).click();
  await expect(page.getByRole("heading", { name: "Transaction Analysis" })).toBeVisible();
  // Dev mode compiles/hydrates on demand; interacting before hydration lets
  // React reset the controlled inputs. Wait until the page is quiet first.
  await page.waitForLoadState("networkidle");

  await page.getByLabel("Transaction ID").fill("TX-E2E-1001");
  await expect(page.getByLabel("Transaction ID")).toHaveValue("TX-E2E-1001");
  await page.getByLabel("Account ID").fill("ACC-E2E-1001");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("Transaction Type").selectOption("Withdrawal");
  await page.getByLabel("Location").fill("Lagos, NG");
  await page.getByLabel("Channel").selectOption("Mobile");
  await page.getByLabel("Date and time").fill(TIMESTAMP);
  await expect(page.getByLabel("Date and time")).toHaveValue(TIMESTAMP);

  await page.getByRole("button", { name: "Analyze Transaction" }).click();

  await expect(page.getByText("No risk score: the risk model could not check this transaction.")).toBeVisible();
  await expect(page.getByText("Transaction saved to this browser's History.")).toBeVisible();
  await expect(page.getByText(/Priority score|heuristic points/)).toHaveCount(0);
  expect(chatRequests).toBe(0);
});

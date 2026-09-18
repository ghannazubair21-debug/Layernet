import { test, expect } from "@playwright/test";

test("analyzes a transaction and displays the resulting risk assessment", async ({ page }) => {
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

  await page.getByLabel("Transaction ID").fill("TX-E2E-1001");
  await page.getByLabel("Amount").fill("10000");
  await page.getByLabel("Transaction Type").selectOption("Withdrawal");
  await page.getByLabel("Location").fill("Lagos, NG");
  await page.getByLabel("Device / Channel").selectOption("Mobile");

  await page.getByRole("button", { name: "Analyze Transaction" }).click();

  await expect(page.getByText(/Risk:\s*High/)).toBeVisible();
  await expect(page.getByText(/Score:\s*85/)).toBeVisible();
  await expect(page.getByText("High-risk country of origin", { exact: true })).toBeVisible();
  await expect(page.getByText("Transaction analyzed and saved to History.")).toBeVisible();
  expect(chatRequests).toBe(0);
});

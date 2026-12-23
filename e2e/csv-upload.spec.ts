import { test, expect } from "@playwright/test";

// Runs in the dev-only browser mode: the same server model scores each row and
// nothing reaches a database. With no deployed model every row is "Not scored".
const CSV = [
  "transaction_id,account_id,date_time,amount,currency,type,channel",
  "UP-2,ACC-UP,2026-01-16T10:00:00Z,25.00,USD,Purchase,Web",
  "UP-1,ACC-UP,2026-01-15T10:00:00Z,20.00,USD,Purchase,POS",
  "UP-PKR,ACC-UP,2026-01-17T10:00:00Z,5000,PKR,Purchase,Web",
  "UP-NOBODY,,2026-01-17T11:00:00Z,30,USD,Purchase,Web",
  "UP-BAD,ACC-UP,17/01/2026,30,USD,Purchase,Web",
].join("\r\n");
const file = { name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) };

test("a CSV file is checked, then saved, and rows the model cannot check get a reason and no score", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/upload");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("CSV file").setInputFiles(file);
  await expect(page.getByText("4 rows ready.")).toBeVisible();
  await expect(page.getByText("Line 6 (UP-BAD)")).toBeVisible();
  await page.getByRole("button", { name: "Save and check 4 rows" }).click();

  const rows = page.getByRole("list", { name: "Uploaded rows" }).getByRole("listitem");
  await expect(rows).toHaveCount(4, { timeout: 60_000 });
  await expect(rows.filter({ hasText: "UP-PKR" })).toContainText(/Not scored: .+/);
  await expect(rows.filter({ hasText: "UP-NOBODY" })).toContainText(/Not scored: .+/);
  await expect(page.getByText("UP-BAD")).toHaveCount(0);

  // The same file again changes nothing.
  await page.getByRole("button", { name: "Upload another file" }).click();
  await page.getByLabel("CSV file").setInputFiles(file);
  await page.getByRole("button", { name: "Save and check 4 rows" }).click();
  await expect(rows.filter({ hasText: "Already saved" })).toHaveCount(4);

  await page.goto("/history");
  await expect(page.getByText("UP-PKR").first()).toBeVisible();
  await page.goto("/review-queue");
  await expect(page.getByRole("heading", { level: 1, name: "Review queue" })).toBeVisible();
  await expect(page.getByText("UP-PKR")).toHaveCount(0);
});

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, open, test } from "../../../e2e/signed-in/helpers";

const OUT = resolve(__dirname, "../../figures/screens");
const VIEW = { width: 1440, height: 900 };

// The four transactions of the December report, typed into the form one by one.
const TYPED = [
  { id: "TX-RPT-001", amount: "42.50", currency: "USD", type: "Purchase", location: "Lahore, Pakistan", channel: "POS", device: "D-0001", time: "2026-12-01T14:10" },
  { id: "TX-RPT-002", amount: "18.90", currency: "USD", type: "Purchase", location: "Lahore, Pakistan", channel: "POS", device: "D-0001", time: "2026-12-03T12:30" },
  { id: "TX-RPT-004", amount: "1000000", currency: "PKR", type: "Refund", location: "Karachi, Pakistan", channel: "Web", device: "D-0002", time: "2026-12-04T02:00" },
  { id: "TX-RPT-003", amount: "960.00", currency: "USD", type: "Purchase", location: "Dubai, UAE", channel: "Web", device: "D-0003", time: "2026-12-05T02:40" },
];

// A made-up file: two accounts with ordinary purchases, one of them with sudden large night-time
// payments, one row in another currency, one without an account and one with a wrong amount.
const day = (n: number) => String(n).padStart(2, "0");
const CSV = [
  "transaction_id,account_id,date_time,amount,currency,type,channel,location",
  ...Array.from({ length: 12 }, (_, i) => `BNK-${day(i + 1)}01,ACC-7001,2026-12-${day(i + 1)}T12:00:00Z,${20 + i}.00,USD,Purchase,POS,Lahore`),
  ...Array.from({ length: 6 }, (_, i) => `BNK-${day(i + 1)}02,ACC-7002,2026-12-${day(2 * i + 2)}T17:30:00Z,${55 + 3 * i}.40,USD,Purchase,Web,Karachi`),
  ...[980, 1040, 870, 1110].map((amount, i) => `BNK-140${i + 1},ACC-7001,2026-12-14T02:${10 + 7 * i}:00Z,${amount}.00,USD,Purchase,Web,Dubai`),
  "BNK-1501,ACC-7002,2026-12-15T10:00:00Z,45000,PKR,Purchase,Web,Karachi",
  "BNK-1502,,2026-12-15T11:00:00Z,75.00,USD,Purchase,POS,Lahore",
  "BNK-1503,ACC-7002,2026-12-15T12:00:00Z,12o.00,USD,Purchase,POS,Lahore",
].join("\n");

const LOG = `${OUT}/shots-log_dec2026d.json`;
const log: Record<string, unknown> = existsSync(LOG) ? JSON.parse(readFileSync(LOG, "utf8")) : {};
const mainText = async (page: Page) => (await page.getByRole("main").innerText()).split("\n").map((line) => line.trim()).filter(Boolean);

async function shoot(page: Page, name: string, fullPage = false) {
  // The framework's badge and the Component Lab link exist only in development builds.
  await page.addStyleTag({ content: "nextjs-portal,li:has(>a[href='/micro-interactions']){display:none!important}" });
  await page.waitForTimeout(1200);
  if (fullPage) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: VIEW.width, height: Math.min(2000, Math.max(VIEW.height, height)) });
    await page.waitForTimeout(600);
  }
  await page.screenshot({ path: `${OUT}/${name}_dec2026d.png` });
  await page.setViewportSize(VIEW);
  log[name] = await mainText(page);
  writeFileSync(LOG, `${JSON.stringify(log, null, 1)}\n`);
}

test.use({ viewport: VIEW, deviceScaleFactor: 1.5, timezoneId: "UTC", locale: "en-US", colorScheme: "light" });

test("report screenshots", async ({ as }) => {
  test.setTimeout(900_000);
  const page = await as("lead");
  await page.setViewportSize(VIEW);

  await open(page, "/analysis");
  for (const row of TYPED) {
    await page.getByLabel("Transaction ID").fill(row.id);
    await page.getByLabel("Account ID").fill("ACC-RPT-01");
    await page.getByLabel("Amount").fill(row.amount);
    await page.getByLabel("Currency").selectOption(row.currency);
    await page.getByLabel("Transaction Type").selectOption(row.type);
    await page.getByLabel("Channel").selectOption(row.channel);
    await page.getByLabel("Date and time").fill(row.time);
    await page.getByLabel("Location").fill(row.location);
    await page.getByLabel("Device ID").fill(row.device);
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/transactions") && r.request().method() === "POST", { timeout: 60_000 });
    await page.getByRole("button", { name: "Analyze Transaction" }).click();
    expect((await saved).status()).toBe(201);
    await expect(page.getByRole("button", { name: "Analyze Transaction" })).toBeEnabled({ timeout: 60_000 });
  }
  await shoot(page, "analysis-result", true);

  await open(page, "/upload");
  await page.getByLabel("CSV file").setInputFiles({ name: "bank-transactions.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
  await expect(page.getByRole("button", { name: /^Save and check/ })).toBeVisible();
  await shoot(page, "upload-check", true);
  await page.getByRole("button", { name: /^Save and check/ }).click();
  await expect(page.getByRole("list", { name: "Uploaded rows" })).toBeVisible({ timeout: 120_000 });
  await shoot(page, "upload-result", true);

  await open(page, "/review-queue");
  const waiting = page.getByRole("list", { name: "Transactions waiting for review" });
  await expect(waiting).toBeVisible({ timeout: 60_000 });
  await shoot(page, "review-queue", true);

  await open(page, "/dashboard");
  await expect(page.getByRole("main")).toContainText("BNK-", { timeout: 60_000 });
  await shoot(page, "dashboard", true);

  await open(page, "/history");
  await page.locator("table").getByRole("button", { name: /TX-RPT-003/ }).first().click({ timeout: 60_000 });
  await expect(page.getByRole("dialog")).toBeVisible();
  await shoot(page, "history-drawer");
  log["history-drawer dialog"] = (await page.getByRole("dialog").innerText()).split("\n").filter(Boolean);

  await open(page, "/review-queue");
  await waiting.getByRole("checkbox").first().check();
  await page.getByLabel("Case title").fill("Sudden night-time purchases, ACC-7001");
  await page.getByRole("button", { name: "Open case" }).click();
  await expect(page).toHaveURL(/\/cases\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Sudden night-time purchases");
  await shoot(page, "case-detail", true);
});

test("members panel", async ({ as }) => {
  const page = await as("admin");
  await page.setViewportSize(VIEW);
  await open(page, "/settings");
  await expect(page.getByText("E2E Analyst").first()).toBeVisible({ timeout: 60_000 });
  await shoot(page, "settings-members", true);
});

// Needs the local Python environment and ULB models (ml/.venv, ml/artifacts) and a sample file.
test("benchmark", async ({ as }) => {
  const sample = process.env.ULB_SAMPLE_CSV ?? "";
  test.skip(!existsSync(sample), "Set ULB_SAMPLE_CSV to a ULB sample CSV.");
  const page = await as("analyst");
  await page.setViewportSize(VIEW);
  await open(page, "/benchmark");
  await page.getByLabel("ULB dataset CSV").setInputFiles(sample);
  await expect(page.getByText(/Rows scored/i).first()).toBeVisible({ timeout: 200_000 });
  await shoot(page, "benchmark-results", true);
});

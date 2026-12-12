// Captures the report screenshots (Figures 4.4–4.6) from the local dev server in test mode.
import { chromium } from "playwright";
const out = process.argv[2];
const base = "http://127.0.0.1:3100";
const records = [
  { id: "TX-RPT-001", acc: "ACC-RPT-01", amount: "42.50", cur: "USD", type: "Purchase", loc: "Lahore, Pakistan", ch: "POS", dev: "D-0001", ts: "2026-12-01T14:10" },
  { id: "TX-RPT-002", acc: "ACC-RPT-01", amount: "18.90", cur: "USD", type: "Purchase", loc: "Lahore, Pakistan", ch: "POS", dev: "D-0001", ts: "2026-12-03T12:30" },
  { id: "TX-RPT-004", acc: "ACC-RPT-01", amount: "1000000", cur: "PKR", type: "Refund", loc: "Karachi, Pakistan", ch: "Web", dev: "D-0002", ts: "2026-12-04T02:00" },
  { id: "TX-RPT-003", acc: "ACC-RPT-01", amount: "960.00", cur: "USD", type: "Purchase", loc: "Dubai, UAE", ch: "Web", dev: "D-0003", ts: "2026-12-05T02:40" },
];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", timezoneId: "UTC" });
const page = await ctx.newPage();
// hide the Next.js development badge, which is not part of the application
await ctx.addInitScript(() => {
  const css = "nextjs-portal{display:none!important}";
  document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); });
});
await page.goto(base + "/analysis");
await page.getByRole("button", { name: "Light theme" }).click();
const log = [];
for (const r of records) {
  await page.getByLabel("Transaction ID").fill(r.id);
  await page.getByLabel("Account / User ID (optional)").fill(r.acc);
  await page.getByLabel("Amount").fill(r.amount);
  await page.getByLabel("Currency").selectOption(r.cur);
  await page.getByLabel("Transaction Type").selectOption(r.type);
  await page.getByLabel("Location").fill(r.loc);
  await page.getByLabel("Channel").selectOption(r.ch);
  await page.getByLabel("Device ID (optional)").fill(r.dev);
  await page.getByLabel("Timestamp").fill(r.ts);
  await page.getByRole("button", { name: "Analyze Transaction" }).click();
  await page.getByText(`Transaction ${r.id}`).first().waitFor({ timeout: 30000 }).catch(() => {});
  await page.getByText(/saved to this browser/i).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  const dossier = await page.locator("main").innerText();
  const m = dossier.match(/ASSESSMENT DOSSIER\s*\n([\s\S]{0,160})/i);
  log.push({ id: r.id, head: m ? m[1].replace(/\s+/g, " ").slice(0, 120) : "?" });
}
await page.screenshot({ path: `${out}/analysis-result_dec2026b.png` });
await page.goto(base + "/dashboard");
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/dashboard_dec2026b.png` });
await page.goto(base + "/history");
await page.waitForTimeout(2500);
await page.locator("table").getByRole("button", { name: /TX-RPT-003/ }).first().click({ timeout: 60000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/history-drawer_dec2026b.png` });
console.log(JSON.stringify(log, null, 1));
await browser.close();

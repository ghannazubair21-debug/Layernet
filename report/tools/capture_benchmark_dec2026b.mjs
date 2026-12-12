// Captures report Figure 4.7 (Benchmark page after replaying a ULB sample) from the local dev server.
// Usage: node capture_benchmark_dec2026b.mjs <out-dir> <ulb-sample.csv>
import { chromium } from "playwright";
const [out, csv] = process.argv.slice(2);
const base = "http://127.0.0.1:3100";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, timezoneId: "UTC", locale: "en-US", colorScheme: "light" });
const page = await ctx.newPage();
await page.goto(base + "/benchmark", { timeout: 180000 });
await page.getByRole("button", { name: "Light theme" }).click();
await page.getByLabel("ULB dataset CSV").setInputFiles(csv);
await page.getByText(/Rows scored/i).first().waitFor({ timeout: 300000 });
await page.waitForTimeout(1500);
// hide the Next.js development badge, which is not part of the application
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await page.evaluate(() => window.scrollTo(0, 0));
const h = await page.evaluate(() => document.documentElement.scrollHeight);
await page.setViewportSize({ width: 1440, height: Math.max(900, h) });
await page.waitForTimeout(700);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: `${out}/benchmark-results_dec2026b.png` });
console.log((await page.locator("main").innerText()).slice(0, 1600));
await browser.close();

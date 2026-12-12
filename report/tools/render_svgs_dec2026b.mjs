// Renders report/diagrams/src/*_dec2026b.svg to PNG at 3x scale with the repo's Playwright Chromium (no network).
import { chromium } from "playwright";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "diagrams", "src");
const out = join(here, "..", "diagrams", "out");
const browser = await chromium.launch();
for (const f of readdirSync(src).filter((n) => n.endsWith("_dec2026b.svg"))) {
  const svg = readFileSync(join(src, f), "utf8");
  const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/);
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 3 });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: join(out, f.replace(".svg", ".png")) });
  await page.close();
  console.log("rendered", f);
}
await browser.close();

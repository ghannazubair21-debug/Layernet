// Renders report/diagrams/src/*_<suffix>.svg to PNG at 3x scale with the repo's Playwright Chromium (no network).
// Usage: node report/tools/render_svgs_dec2026d.mjs [suffix], default dec2026d
import { chromium } from "playwright";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const suffix = `_${process.argv[2] ?? "dec2026d"}.svg`;
const diagrams = join(dirname(fileURLToPath(import.meta.url)), "..", "diagrams");
const browser = await chromium.launch();
for (const file of readdirSync(join(diagrams, "src")).filter((name) => name.endsWith(suffix))) {
  const svg = readFileSync(join(diagrams, "src", file), "utf8");
  const [, width, height] = svg.match(/width="(\d+)" height="(\d+)"/);
  const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: 3 });
  await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: join(diagrams, "out", file.replace(".svg", ".png")) });
  await page.close();
  console.log("rendered", file);
}
await browser.close();

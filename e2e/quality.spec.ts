import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Whole-app quality gate (Phase 7): every product page loads without page
 * errors or console errors and has no serious or critical WCAG 2.1 A/AA
 * violations found by axe. Runs in the dev-only E2E bypass (local records
 * mode); external AI hosts are blocked, so no provider request occurs.
 */
const PAGES = [
  { path: "/", name: "Home" },
  { path: "/dashboard", name: "Dashboard" },
  { path: "/analysis", name: "Analysis" },
  { path: "/upload", name: "Upload CSV" },
  { path: "/review-queue", name: "Review queue" },
  { path: "/history", name: "History" },
  { path: "/analytics", name: "Analytics" },
  { path: "/benchmark", name: "Benchmark" },
  { path: "/cases", name: "Cases" },
  { path: "/settings", name: "Settings" },
  { path: "/health", name: "Health" },
  { path: "/invite", name: "Invite" },
] as const;

// The dev server compiles each route on first visit; with parallel workers that alone can take >30 s.
test.describe.configure({ timeout: 60_000 });

const WCAG_TAGS =["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function openAndWatch(page: Page, path: string) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console error: ${message.text()}`);
  });
  await page.route("**/*generativelanguage.googleapis.com/**", (route) => route.abort());
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  return problems;
}

for (const { path, name } of PAGES) {
  test.describe(`${name} (${path})`, () => {
    test("loads with a main landmark and no page or console errors", async ({ page }) => {
      const problems = await openAndWatch(page, path);
      await expect(page.getByRole("main")).toBeVisible();
      expect(problems).toEqual([]);
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`has no serious or critical accessibility violations (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await openAndWatch(page, path);
        const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        const blocking = violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id} at ${n.target.join(" ")}: ${n.failureSummary?.replace(/\s+/g, " ")} | ${n.html.slice(0, 160)}`));
        expect(blocking).toEqual([]);
      });
    }
  });
}

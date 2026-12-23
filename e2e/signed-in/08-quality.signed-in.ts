import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { api, expect, open, openCase, saveTransaction, test, unique } from "./helpers";

const PAGES = ["/", "/dashboard", "/analysis", "/upload", "/review-queue", "/history", "/analytics", "/benchmark", "/cases", "/settings", "/health"];
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console error: ${message.text()}`);
  });
  return problems;
}

async function violations(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id} at ${n.target.join(" ")}: ${n.failureSummary?.replace(/\s+/g, " ")} | ${n.html.slice(0, 160)}`));
}

async function checkPage(page: Page, path: string) {
  const problems = watch(page);
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, path);
  await expect(page.getByRole("main")).toBeVisible();
  expect.soft(problems, `${path} errors`).toEqual([]);
  expect.soft(await violations(page), `${path} light`).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, path);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect.soft(await violations(page), `${path} dark`).toEqual([]);
}

for (const path of PAGES) {
  test(`${path} signed in: no errors and no serious accessibility problems, light and dark`, async ({ as }) => {
    const page = await as("lead");
    await saveTransaction(page);
    await checkPage(page, path);
    // Signed-in records live in the workspace, so these pages must not say otherwise.
    if (path === "/dashboard" || path === "/analytics") await expect(page.getByRole("main")).not.toContainText("this browser");
  });
}

test("case detail, open, with validation messages: no errors and no serious accessibility problems, light and dark", async ({ as }) => {
  const page = await as("lead");
  const first = await saveTransaction(page);
  const second = await saveTransaction(page);
  const caseId = await openCase(page, unique("Quality"), [first.recordId, second.recordId]);
  await api(page, "POST", `/api/cases/${caseId}/events`, { kind: "comment", body: "A comment" });
  await checkPage(page, `/cases/${caseId}`);

  // Validation messages are part of the page too.
  await page.getByRole("button", { name: "Close case" }).click();
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Choose a conclusion.")).toBeVisible();
  expect.soft(await violations(page), "validation errors").toEqual([]);
});

test("case detail, closed: no errors and no serious accessibility problems, light and dark", async ({ as }) => {
  const page = await as("lead");
  const saved = await saveTransaction(page);
  const caseId = await openCase(page, unique("Quality"), [saved.recordId]);
  await api(page, "POST", `/api/cases/${caseId}/events`, { kind: "close", disposition: "not_fraud", rationale: "Checked" });
  await checkPage(page, `/cases/${caseId}`);
});

test("a small phone screen: case detail does not scroll sideways", async ({ as }) => {
  const page = await as("lead");
  const saved = await saveTransaction(page);
  const caseId = await openCase(page, unique("Phone"), [saved.recordId]);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [`/cases/${caseId}`, "/cases", "/history", "/settings"]) {
    await open(page, path);
    await expect(page.getByRole("main")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(overflow, path).toBeLessThanOrEqual(0);
  }
});

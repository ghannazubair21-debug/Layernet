import { clerk } from "@clerk/testing/playwright";
import { testEmail } from "../../scripts/e2e/test-users.mjs";
import { api, expect, open, sharedWorkspaceId, test } from "./helpers";

const PROTECTED_PAGES = ["/dashboard", "/analysis", "/upload", "/review-queue", "/history", "/analytics", "/benchmark", "/cases", "/settings", "/health"];
const SOME_ID = "00000000-0000-4000-8000-000000000000";
const PROTECTED_APIS: ["GET" | "POST", string][] = [
  ["GET", "/api/workspace"],
  ["GET", "/api/transactions"],
  ["POST", "/api/transactions"],
  ["POST", "/api/transactions/upload"],
  ["GET", "/api/review-queue"],
  ["GET", `/api/transactions/${SOME_ID}`],
  ["GET", "/api/cases"],
  ["POST", "/api/cases"],
  ["GET", `/api/cases/${SOME_ID}`],
  ["POST", `/api/cases/${SOME_ID}/events`],
  ["POST", `/api/cases/${SOME_ID}/assist`],
  ["POST", "/api/imports/legacy"],
  ["GET", "/api/chat"],
  ["POST", "/api/chat"],
  ["POST", "/api/benchmark"],
];

test.describe("signed out", () => {
  test("the landing page is public", async ({ signedOut }) => {
    const page = await signedOut();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Welcome to LayerNet" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  });

  for (const path of PROTECTED_PAGES) {
    test(`${path} redirects to sign-in`, async ({ signedOut }) => {
      const page = await signedOut();
      await page.goto(path, { timeout: 90_000 });
      await expect(page).toHaveURL(/\/sign-in/);
      // The return address must stay on the host the visitor used.
      expect(new URL(page.url()).host).toBe("127.0.0.1:3100");
    });
  }

  test("every API refuses with 401", async ({ request }) => {
    for (const [method, path] of PROTECTED_APIS) {
      const response = await request.fetch(path, { method, ...(method === "POST" ? { data: {} } : {}) });
      expect.soft(response.status(), `${method} ${path}`).toBe(401);
      expect.soft(await response.text(), `${method} ${path}`).not.toMatch(/"items"|"fact"|"case"/);
    }
  });
});

test("signing in opens the workspace and survives a reload; signing out ends it", async ({ signedOut }) => {
  const page = await signedOut();
  await page.goto("/sign-in", { timeout: 90_000 });
  await clerk.signIn({ page, emailAddress: testEmail("viewer") });
  await open(page, "/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("E2E Viewer")).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("E2E Viewer")).toBeVisible();
  expect((await api(page, "GET", "/api/workspace")).body.workspace.id).toBe(sharedWorkspaceId());

  await page.getByRole("button", { name: /user menu|user button/i }).click();
  await page.getByRole("dialog", { name: "Account panel" }).getByRole("button", { name: "Sign out" }).click();
  await page.waitForFunction(() => Boolean(window.Clerk?.loaded && !window.Clerk.session));
  // Clerk clears the session cookie just after the client state; poll until the server sees it.
  await expect.poll(() => page.evaluate(async () => (await fetch("/api/workspace")).status)).toBe(401);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in/);
});

test("a forged or unsigned session cookie is refused", async ({ playwright, baseURL }) => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const forged = `${encode({ alg: "none", typ: "JWT" })}.${encode({ sub: "user_forged", iss: "https://example.invalid", exp: 4_000_000_000 })}.`;
  const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { cookie: `__session=${forged}`, authorization: `Bearer ${forged}` } });
  const response = await request.get("/api/workspace");
  expect(response.status()).toBe(401);
  await request.dispose();
});

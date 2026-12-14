import { join } from "node:path";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";

declare global {
  interface Window {
    Clerk?: { loaded?: boolean; session?: { getToken(options?: { skipCache?: boolean }): Promise<string | null> } | null };
  }
}

export type Role = "viewer" | "analyst" | "lead" | "admin" | "outsider";

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Run signed-in tests with: npm run e2e:signed-in (${name} is missing)`);
  return value;
}

export const sharedWorkspaceId = () => required("LAYERNET_E2E_WORKSPACE_ID");
/** A second workspace where only the lead is a member, as a viewer. */
export const secondWorkspaceId = () => required("LAYERNET_E2E_SECOND_WORKSPACE_ID");
export const userIdOf = (role: Exclude<Role, "outsider">): string =>
  (JSON.parse(required("LAYERNET_E2E_USER_IDS")) as Record<string, string>)[role];

/** Unique per run, so a repeated run never meets its own earlier ids. */
let counter = 0;
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter += 1)}`;

/** Hosts no test may ever reach. */
const AI_HOSTS = /generativelanguage\.googleapis\.com|aiplatform\.googleapis\.com|ai-gateway\.vercel\.sh/;

async function contextFor(browser: Browser, role: Role | null): Promise<BrowserContext> {
  const context = await browser.newContext(
    role ? { storageState: join(required("LAYERNET_E2E_STATE_DIR"), `${role}.json`) } : { storageState: { cookies: [], origins: [] } },
  );
  await setupClerkTestingToken({ context });
  await context.route(AI_HOSTS, (route) => route.abort());
  return context;
}

type Fixtures = { as: (role: Role) => Promise<Page>; signedOut: () => Promise<Page> };

/** `as("lead")` opens a page signed in as that user; every context closes with the test. */
export const test = base.extend<Fixtures>({
  as: async ({ browser }, provide) => {
    const contexts: BrowserContext[] = [];
    await provide(async (role) => {
      const context = await contextFor(browser, role);
      contexts.push(context);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
  signedOut: async ({ browser }, provide) => {
    const contexts: BrowserContext[] = [];
    await provide(async () => {
      const context = await contextFor(browser, null);
      contexts.push(context);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
});
export { expect };

/** Opens a page and waits until it is quiet and Clerk has a live session. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path, { timeout: 90_000 });
  await page.waitForFunction(() => Boolean(window.Clerk?.loaded && window.Clerk.session), undefined, { timeout: 60_000 });
  // Dev mode hydrates on demand; interacting earlier lets React reset controlled inputs.
  await page.waitForLoadState("networkidle");
}

export interface ApiResult {
  status: number;
  // Response bodies are asserted field by field in the tests.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** Calls an API route from the signed-in page itself, so cookies, Origin and Host are real. */
export async function api(page: Page, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult> {
  if (page.url() === "about:blank") await open(page, "/");
  // Session tokens live one minute; refresh so a slow test does not turn into a false 401.
  await page.evaluate(() => window.Clerk?.session?.getToken({ skipCache: true }));
  return page.evaluate(
    async ([m, p, b, h]) => {
      const response = await fetch(p, {
        method: m,
        headers: { ...(b === null ? {} : { "content-type": "application/json" }), ...h },
        ...(b === null ? {} : { body: b }),
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Keep the raw text.
      }
      return { status: response.status, body: parsed };
    },
    [method, path, body === undefined ? null : JSON.stringify(body), headers] as const,
  );
}

export const transactionInput = (id: string, overrides: Record<string, unknown> = {}) => ({
  sourceTransactionId: id,
  eventTime: "2026-01-15T12:00:00Z",
  amount: 10_000,
  currency: "USD",
  type: "Withdrawal",
  channel: "Mobile",
  location: "Lagos, NG",
  ...overrides,
});

/** Saves a transaction through the API and returns its record id. */
export async function saveTransaction(page: Page, id = unique("TX")): Promise<{ id: string; recordId: string }> {
  const result = await api(page, "POST", "/api/transactions", transactionInput(id));
  expect(result.status).toBe(201);
  return { id, recordId: result.body.fact.id };
}

/** Opens a case through the API and returns its id. */
export async function openCase(page: Page, title: string, transactionIds: string[]): Promise<string> {
  const result = await api(page, "POST", "/api/cases", { title, transactionIds });
  expect(result.status).toBe(201);
  return result.body.case.id;
}

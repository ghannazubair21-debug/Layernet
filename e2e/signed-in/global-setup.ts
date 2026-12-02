import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { clerk, clerkSetup } from "@clerk/testing/playwright";
import { chromium, type FullConfig } from "@playwright/test";
import { TEST_ROLES, testEmail } from "../../scripts/e2e/test-users.mjs";
import { required } from "./helpers";

/**
 * Runs once, after the dev server is up and before any test. Stops the whole
 * run unless the server is demonstrably using the test Clerk app, the
 * throwaway database and no Gemini key. Then saves one sign-in per user.
 */
export default async function globalSetup(config: FullConfig) {
  const publishableKey = required("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
  const secretKey = required("CLERK_SECRET_KEY");
  // dotenv off: the helper would otherwise read the app's own .env.local.
  await clerkSetup({ publishableKey, secretKey, dotenv: false });

  const baseURL = config.projects[0].use.baseURL;
  if (!baseURL) throw new Error("No base URL.");
  const html = await (await fetch(`${baseURL}/`)).text();
  const served = new Set(html.match(/pk_(?:test|live)_[A-Za-z0-9+/=_-]+/g) ?? []);
  if (served.size !== 1 || !served.has(publishableKey)) throw new Error("Stopped: the server is not using the test Clerk app.");

  const stateDir = required("LAYERNET_E2E_STATE_DIR");
  mkdirSync(stateDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const role of TEST_ROLES) {
      const context = await browser.newContext({ baseURL });
      const page = await context.newPage();
      await page.goto("/", { timeout: 120_000 });
      await clerk.signIn({ page, emailAddress: testEmail(role) });
      await page.waitForFunction(() => Boolean(window.Clerk?.session));
      if (role === "admin") {
        const answer = await page.evaluate(async () => {
          const get = async (path: string) => (await fetch(path)).json();
          return { chat: await get("/api/chat"), workspace: await get("/api/workspace") };
        });
        if (answer.chat.configured !== false) throw new Error("Stopped: a Gemini key is loaded (or its state is unknown).");
        if (answer.workspace.workspace?.id !== required("LAYERNET_E2E_WORKSPACE_ID")) throw new Error("Stopped: the server is not using the throwaway database.");
      }
      await context.storageState({ path: join(stateDir, `${role}.json`) });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

import { defineConfig, devices } from "@playwright/test";

/**
 * Signed-in browser tests. Start them with `npm run e2e:signed-in`, which runs
 * the safety checks and provides the environment; this file alone refuses.
 * The default `playwright.config.ts` never matches these files.
 */
const port = process.env.LAYERNET_E2E_PORT;
if (!port || !process.env.LAYERNET_E2E_DB_PROXY || !process.env.LAYERNET_E2E_STATE_DIR) {
  throw new Error("Run signed-in tests with: npm run e2e:signed-in");
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e/signed-in",
  testMatch: "**/*.signed-in.ts",
  globalSetup: "./e2e/signed-in/global-setup.ts",
  outputDir: "./test-results/signed-in",
  // One worker: tests share a workspace, and one dev server compiles every page.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  // Generous: page loads vary threefold on a small machine. Assertions keep their own limit.
  timeout: 300_000,
  reporter: "list",
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    viewport: { width: 1280, height: 720 },
    // Traces, videos and screenshots could hold session tokens or page data; keep none.
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  webServer: {
    command: `npx next dev --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

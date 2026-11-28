import { defineConfig, devices } from "@playwright/test";

/**
 * LayerNet — Playwright E2E test configuration.
 *
 * CI runs headless Chromium. Local developers can also run `npm run e2e:ui`.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "dot" : "list",
  // The dev server compiles routes on first visit; under parallel workers that can exceed the 5 s default.
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000",
    trace: "on-first-retry",
    // LayerNet reads CSS custom properties heavily; give the browser a stable
    // viewport so responsive layouts render deterministically.
    viewport: { width: 1280, height: 720 },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Next dev server needs to be up before tests run.
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // E2E runs without real Clerk sessions. The bypass only works on the dev server
    // (NODE_ENV=development) for loopback requests; see lib/server/auth/mode.ts.
    env: { LAYERNET_E2E_AUTH_BYPASS: "1" },
  },
});
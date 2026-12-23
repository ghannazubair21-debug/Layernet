import { resolve } from "node:path";
import signedIn from "../../../playwright.signed-in.config";

/**
 * Takes the report's screenshots from the real, signed-in application:
 *
 *   npm run e2e:signed-in -- --config report/tools/capture/playwright.capture.config.ts
 *
 * It reuses the safe signed-in test setup (separate Clerk app, throwaway local
 * Postgres, the deployed model bundle), so nothing on the pictures is drawn by hand
 * and no real workspace is touched. See report-screens.capture.ts for the inputs.
 */
const root = resolve(__dirname, "../../..");

export default {
  ...signedIn,
  testDir: __dirname,
  testMatch: "**/*.capture.ts",
  globalSetup: resolve(root, "e2e/signed-in/global-setup.ts"),
  outputDir: resolve(root, "test-results/capture"),
  webServer: { ...signedIn.webServer, cwd: root },
};

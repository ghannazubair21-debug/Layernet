import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Opt-in checks of the signed-in test setup (the database one needs Docker): npm run e2e:db-check
export default defineConfig({
  resolve: { alias: { "@": resolve(process.cwd()) } },
  test: { environment: "node", include: ["e2e/signed-in/*.check.ts"], testTimeout: 30_000 },
});

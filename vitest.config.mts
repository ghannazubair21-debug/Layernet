import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const root = resolve(process.cwd());

// Suites that boot an in-process Postgres (PGlite). Each boot is CPU-heavy WASM
// work, so they run after the unit suites, two files at a time, instead of
// competing with everything else for the CPU.
const DATABASE_SUITES = ["lib/server/db/__tests__/**/*.test.ts", "lib/server/auth/__tests__/access.test.ts", "lib/server/limits/__tests__/**/*.test.ts", "lib/server/transactions/__tests__/**/*.test.ts", "app/api/__tests__/records.routes.test.ts", "app/api/__tests__/caseAssist.route.test.ts"];

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
      "@/": root + "/",
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    // `include` lives on each project: with `extends: true` a root include would be merged into both.
    exclude: ["**/node_modules/**", "**/e2e/**", "**/build/**", "**/.next/**"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["**/*.{test,spec}.{ts,tsx}"],
          exclude: DATABASE_SUITES,
        },
      },
      {
        extends: true,
        test: {
          name: "database",
          include: DATABASE_SUITES,
          maxWorkers: 2,
          sequence: { groupOrder: 1 },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["components/**/*.{ts,tsx}", "app/**/*.{ts,tsx}", "lib/**/*.ts"],
      exclude: ["**/*.test.{ts,tsx}", "**/*.d.ts"],
    },
  },
});
import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const root = resolve(process.cwd());

export default defineConfig({
  resolve: {
    alias: [
      // "server-only" throws outside a React Server environment; tests run server modules directly.
      { find: "server-only", replacement: resolve(root, "tests/support/server-only.ts") },
      { find: /^@\//, replacement: `${root}/` },
    ],
  },
  test: {
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/node_modules/**", "**/.next/**", "**/.data/**"],
    projects: [
      {
        extends: true,
        test: { name: "ui", environment: "jsdom", include: ["tests/ui/**/*.test.{ts,tsx}"] },
      },
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["tests/server/**/*.test.ts", "tests/unit/**/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

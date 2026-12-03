import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const root = resolve(process.cwd());

/** Performance measurements only (npm run test:perf); not part of npm test. */
export default defineConfig({
  resolve: {
    alias: [
      { find: "server-only", replacement: resolve(root, "tests/support/server-only.ts") },
      { find: /^@\//, replacement: `${root}/` },
    ],
  },
  test: {
    environment: "node",
    include: ["tests/perf/**/*.perf.ts"],
    testTimeout: 900_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Opt-in research harnesses (not part of `npm test`): the E4 rules-baseline scorer and the E6 latency benchmark.
// See ml/reports/sparkov-fyp-evaluation-prereg-v1.md. One file at a time, in one process, so timings are not shared.
export default defineConfig({
  resolve: { alias: { "@": resolve(process.cwd()) } },
  test: {
    environment: "node",
    include: ["scripts/ml/*.eval.ts"],
    fileParallelism: false,
    pool: "forks",
    testTimeout: 3_600_000,
  },
});

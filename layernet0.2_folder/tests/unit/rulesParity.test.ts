import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import { BLOCK_THRESHOLD, REVIEW_THRESHOLD, decisionForScore, riskForScore } from "@/lib/riskBands";

/**
 * Rules baseline v1.1 must be the main project's rules, unchanged. When this
 * folder sits inside the main LayerNet repository, the two scoring files are
 * compared byte-for-byte; when it is deployed on its own, that check is skipped
 * and the behavioural assertions below still pin the thresholds.
 */
const parent = resolve(process.cwd(), "..");
const parentPresent = existsSync(resolve(parent, "lib/fraudAnalysis.ts"));

describe("rules baseline v1.1", () => {
  it.skipIf(!parentPresent).each(["lib/fraudAnalysis.ts", "lib/riskBands.ts"])("%s is byte-identical to the main project", (file) => {
    const here = readFileSync(resolve(process.cwd(), file));
    const there = readFileSync(resolve(parent, file));
    expect(here.equals(there)).toBe(true);
  });

  it("keeps the recorded thresholds", () => {
    expect(REVIEW_THRESHOLD).toBe(60);
    expect(BLOCK_THRESHOLD).toBe(85);
    expect([decisionForScore(59), decisionForScore(60), decisionForScore(84), decisionForScore(85)]).toEqual(["Clear", "Review", "Review", "Block"]);
    expect([riskForScore(59), riskForScore(60), riskForScore(85)]).toEqual(["Low", "Medium", "High"]);
  });

  it("scores a known input the same way the journey test records", () => {
    const result = analyzeTransaction({
      transactionId: "T-1",
      accountId: "",
      amount: 250_000,
      type: "Withdrawal",
      channel: "Web",
      location: "Lahore",
      deviceId: "",
      timestamp: "2026-12-02T18:30:00.000Z",
    } as Parameters<typeof analyzeTransaction>[0]);
    expect(result.riskScore).toBe(73);
    expect(result.decision).toBe("Review");
  });
});

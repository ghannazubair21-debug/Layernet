// @vitest-environment node
/**
 * Parity and behaviour of the TypeScript inference path against the Python
 * reference. Uses the UNTRAINED test-fixture bundle (random weights) so the
 * tests do not depend on a deployed model; the deployed model's own parity
 * fixtures are checked in deployedModel.test.ts.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { encodeSequence, type ModelChannel } from "../accountSequence";
import { toModelEvent, countReasons } from "../eligibility";
import { scoreAndExplain, explanationFactors, type LoadedModel } from "../explain";
import { ServingBundleSchema, canonicalWeightBytes, weightMap } from "../modelBundle";
import { transformerLogit } from "../transformer";

const fixtures = path.join(__dirname, "fixtures");
const bundleText = readFileSync(path.join(fixtures, "test-bundle.json"), "utf8");
const bundle = ServingBundleSchema.parse(JSON.parse(bundleText));
const parity = JSON.parse(readFileSync(path.join(fixtures, "test-parity.json"), "utf8")) as {
  weightsSha256: string;
  cases: Array<{
    name: string;
    current: { time: string; amount: number; channel: ModelChannel };
    history: Array<{ time: string; amount: number; channel: ModelChannel }>;
    features: number[][];
    mask: boolean[];
    logit: number;
    probability: number;
  }>;
};
const model: LoadedModel = {
  bundle,
  forward: { config: bundle.config, weights: weightMap(bundle) },
  artifactSha256: createHash("sha256").update(bundleText).digest("hex"),
};
const sha = (parts: Uint8Array[]) => {
  const hash = createHash("sha256");
  parts.forEach((part) => hash.update(part));
  return hash.digest("hex");
};

describe("account-sequence features match the Python training definition", () => {
  it.each(parity.cases.map((item) => [item.name, item] as const))("%s", (_name, item) => {
    const encoded = encodeSequence(item.current, item.history);
    expect(encoded.mask).toEqual(item.mask);
    encoded.features.forEach((row, r) => row.forEach((value, f) => expect(value).toBeCloseTo(item.features[r][f], 12)));
  });
});

describe("TypeScript Transformer matches the Python reference forward pass", () => {
  it("recomputes the bundle's canonical weight digest", () => {
    expect(sha(canonicalWeightBytes(bundle))).toBe(bundle.weightsSha256);
    expect(parity.weightsSha256).toBe(bundle.weightsSha256);
  });

  it("detects a changed weight", () => {
    const tampered = structuredClone(bundle);
    tampered.weights[3].values[0] += 1e-12;
    expect(sha(canonicalWeightBytes(tampered))).not.toBe(bundle.weightsSha256);
  });

  it.each(parity.cases.map((item) => [item.name, item] as const))("logit for %s", (_name, item) => {
    expect(transformerLogit(model.forward, item.features, item.mask)).toBeCloseTo(item.logit, 9);
  });

  it("ignores the values of padded tokens", () => {
    const item = parity.cases[1];
    const noisy = item.features.map((row, r) => (item.mask[r] ? row : row.map(() => 123)));
    expect(transformerLogit(model.forward, noisy, item.mask)).toBeCloseTo(item.logit, 12);
  });

  it("rejects malformed input", () => {
    expect(() => transformerLogit(model.forward, parity.cases[0].features.slice(1), parity.cases[0].mask.slice(1))).toThrow(RangeError);
  });
});

describe("explanations come from model evaluations", () => {
  const item = parity.cases[2];
  const history = item.history.map((event, index) => ({ ...event, sourceTransactionId: `H-${index}` }));
  const score = scoreAndExplain(model, item.current, history, { historyAvailable: history.length, historyExcluded: [] });

  it("scores exactly like the reference and maps the probability to a decision", () => {
    expect(score.logit).toBeCloseTo(item.logit, 9);
    expect(score.probability).toBeCloseTo(item.probability, 9);
    const expected = score.probability >= 0.8 ? "Block" : score.probability >= 0.5 ? "Review" : "Clear";
    expect(score.decision).toBe(expected);
  });

  it("Shapley values satisfy efficiency exactly", () => {
    const { explanation } = score;
    expect(explanation.contributions.map((c) => c.player)).toEqual(["amount", "time_of_day", "day_of_week", "channel", "history"]);
    const total = explanation.contributions.reduce((sum, c) => sum + c.shapley, 0);
    expect(total).toBeCloseTo(explanation.fullLogit - explanation.referenceLogit, 10);
    expect(explanation.efficiencyGap).toBeLessThan(1e-9);
  });

  it("history occlusion equals the logit change when that event is removed", () => {
    const { explanation } = score;
    expect(explanation.history).toHaveLength(history.length);
    const without = encodeSequence(item.current, item.history.slice(1));
    expect(explanation.history[0].occlusionEffect).toBeCloseTo(score.logit - transformerLogit(model.forward, without.features, without.mask), 12);
  });

  it("with no history, the history player contributes nothing", () => {
    const empty = scoreAndExplain(model, item.current, [], { historyAvailable: 0, historyExcluded: [] });
    expect(empty.explanation.contributions.find((c) => c.player === "history")?.shapley).toBeCloseTo(0, 12);
    expect(empty.explanation.history).toEqual([]);
  });

  it("factor text is derived from the stored numbers", () => {
    const lines = explanationFactors(score);
    expect(lines.at(-1)).toBe(score.explanation.decisionRationale);
    expect(lines.some((line) => line.includes("exact Shapley value"))).toBe(true);
  });
});

describe("eligibility follows the bundle's contract", () => {
  const record = { eventTime: "2026-03-01T10:00:00.000Z", amount: 10, currency: "USD", type: "Purchase", channel: "Web" };

  it("maps an eligible record", () => {
    expect(toModelEvent(record, bundle.eligibility)).toEqual({ ok: true, event: { time: record.eventTime, amount: 10, channel: "web" } });
    expect(toModelEvent({ ...record, channel: null }, bundle.eligibility)).toMatchObject({ ok: true, event: { channel: "unknown" } });
  });

  it.each([
    [{ currency: "PKR" }, /only scores USD/],
    [{ currency: null }, /currency is unknown/],
    [{ type: "Refund" }, /no Refund transactions/],
    [{ type: "Withdrawal" }, /no Withdrawal transactions/],
    [{ channel: "Mobile" }, /no Mobile channel/],
  ])("refuses %o", (change, message) => {
    const result = toModelEvent({ ...record, ...change }, bundle.eligibility);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.join(" ")).toMatch(message);
  });

  it("counts reasons", () => {
    expect(countReasons(["a", "b", "a"])).toEqual([{ reason: "a", count: 2 }, { reason: "b", count: 1 }]);
  });
});

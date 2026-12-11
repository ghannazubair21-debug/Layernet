// @vitest-environment node
/**
 * The DEPLOYED model (models/account-transformer/active.json): it loads
 * through the registry's integrity checks, and the TypeScript runtime
 * reproduces the Python reference on the parity fixtures exported with it.
 * Skipped, visibly, when no model is deployed.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { encodeSequence, type ModelChannel } from "@/lib/ml/accountSequence";
import { scoreAndExplain } from "@/lib/ml/explain";
import { transformerLogit } from "@/lib/ml/transformer";
import { MODEL_ROOT, loadModelFrom } from "../modelRegistry";

const pointerPath = path.join(MODEL_ROOT, "active.json");
const deployed = existsSync(pointerPath);

interface ParityCase {
  name: string;
  current: { time: string; amount: number; channel: ModelChannel };
  history: Array<{ time: string; amount: number; channel: ModelChannel }>;
  features: number[][];
  mask: boolean[];
  logit: number;
  probability: number;
}

describe.skipIf(!deployed)("deployed account-history Transformer", () => {
  const pointer = deployed ? (JSON.parse(readFileSync(pointerPath, "utf8")) as { modelVersion: string; bundle: string }) : null;
  const parity = pointer
    ? (JSON.parse(readFileSync(path.join(MODEL_ROOT, path.dirname(pointer.bundle), "parity-fixtures.json"), "utf8")) as {
        modelVersion: string;
        weightsSha256: string;
        cases: ParityCase[];
      })
    : null;

  it("loads through the registry's integrity checks", async () => {
    const loaded = await loadModelFrom(MODEL_ROOT);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok || !parity || !pointer) return;
    expect(loaded.model.bundle.modelVersion).toBe(pointer.modelVersion);
    expect(parity.modelVersion).toBe(pointer.modelVersion);
    expect(parity.weightsSha256).toBe(loaded.model.bundle.weightsSha256);
  });

  it("reproduces the Python features, logits and scores on every parity case", async () => {
    const loaded = await loadModelFrom(MODEL_ROOT);
    if (!loaded.ok || !parity) throw new Error("model not loaded");
    for (const item of parity.cases) {
      const encoded = encodeSequence(item.current, item.history);
      expect(encoded.mask).toEqual(item.mask);
      encoded.features.forEach((row, r) => row.forEach((value, f) => expect(value).toBeCloseTo(item.features[r][f], 12)));
      expect(transformerLogit(loaded.model.forward, item.features, item.mask)).toBeCloseTo(item.logit, 9);
      const history = item.history.map((event, index) => ({ ...event, sourceTransactionId: `H-${index}` }));
      const score = scoreAndExplain(loaded.model, item.current, history, { historyAvailable: history.length, historyExcluded: [] });
      expect(score.probability).toBeCloseTo(item.probability, 9);
      expect(score.explanation.efficiencyGap).toBeLessThan(1e-9);
    }
  });
});

// @vitest-environment node
/**
 * E6 (sparkov-fyp-evaluation-v1): TypeScript inference latency of the served model by history length.
 *
 * Inference only: the bundle is loaded and verified once (load time reported separately); database
 * reads, HTTP, authentication and JSON serialization are outside the measurement. Inputs are
 * deterministic synthetic events (latency does not depend on the values; the forward pass always
 * processes all 33 positions). Skipped unless LAYERNET_LATENCY_OUTPUT names the output folder.
 *
 *   LAYERNET_LATENCY_OUTPUT=ml/artifacts/sparkov-runtime-latency-v1 npx vitest run --config vitest.ml-eval.config.mts scripts/ml/runtime-latency.eval.ts
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { encodeSequence, MAX_HISTORY, MODEL_CHANNELS, type SequenceEvent } from "@/lib/ml/accountSequence";
import { scoreAndExplain, type HistoryInput, type LoadedModel } from "@/lib/ml/explain";
import { transformerLogit } from "@/lib/ml/transformer";
import { verifyBundle } from "@/lib/server/ml/modelRegistry";

const output = process.env.LAYERNET_LATENCY_OUTPUT;

/** Frozen in ml/reports/sparkov-fyp-evaluation-prereg-v1.md §E6. */
const LATENCY_PROTOCOL = {
  historyLengths: Array.from({ length: MAX_HISTORY }, (_, index) => index + 1),
  globalWarmupForwardPasses: 200,
  warmupPerLength: { forward: 20, scoreAndExplain: 5 },
  repetitionsPerLength: { forward: 200, scoreAndExplain: 50 },
  modelLoadRepetitions: 5,
  clock: "performance.now() around each call",
  order: "history lengths ascending; forward pass then score-and-explain at each length",
} as const;

function percentile(sorted: readonly number[], p: number): number {
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low] + (sorted[high] - sorted[low]) * (rank - low);
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return { n: sorted.length, p50_ms: percentile(sorted, 50), p95_ms: percentile(sorted, 95), mean_ms: mean, min_ms: sorted[0], max_ms: sorted.at(-1)! };
}

function syntheticSequence(historyLength: number): { current: SequenceEvent; history: HistoryInput[] } {
  const start = Date.UTC(2020, 5, 1, 0, 0, 0);
  const history = Array.from({ length: historyLength }, (_, index): HistoryInput => ({
    sourceTransactionId: `h${index}`,
    time: new Date(start + index * 3_600_000).toISOString(),
    amount: 5 + ((index * 37) % 200),
    channel: MODEL_CHANNELS[index % MODEL_CHANNELS.length],
  }));
  return { current: { time: new Date(start + (historyLength + 2) * 3_600_000).toISOString(), amount: 412.5, channel: "web" }, history };
}

function time(fn: () => unknown): number {
  const begin = performance.now();
  fn();
  return performance.now() - begin;
}

it.skipIf(!output)("measures inference latency by history length", () => {
  const out = path.resolve(output!);
  if (existsSync(out) && readdirSync(out).length > 0) throw new Error(`${out} is not empty; refusing to overwrite a run.`);
  mkdirSync(out, { recursive: true });

  const root = path.join(process.cwd(), "models", "account-transformer");
  const active = JSON.parse(readFileSync(path.join(root, "active.json"), "utf8")) as { modelVersion: string; bundle: string; fileSha256: string };
  const bytes = readFileSync(path.join(root, active.bundle));
  const loadSamples: number[] = [];
  let model: LoadedModel | undefined;
  for (let index = 0; index < LATENCY_PROTOCOL.modelLoadRepetitions; index += 1) {
    loadSamples.push(time(() => { model = verifyBundle(bytes, active.fileSha256, active.modelVersion); }));
  }
  const loaded = model!;

  const warm = syntheticSequence(MAX_HISTORY);
  const warmEncoded = encodeSequence(warm.current, warm.history);
  for (let index = 0; index < LATENCY_PROTOCOL.globalWarmupForwardPasses; index += 1) transformerLogit(loaded.forward, warmEncoded.features, warmEncoded.mask);

  const byLength = LATENCY_PROTOCOL.historyLengths.map((historyLength) => {
    const { current, history } = syntheticSequence(historyLength);
    const context = { historyAvailable: historyLength, historyExcluded: [] };
    const encoded = encodeSequence(current, history);
    const forward = () => transformerLogit(loaded.forward, encoded.features, encoded.mask);
    const explain = () => scoreAndExplain(loaded, current, history, context);
    for (let i = 0; i < LATENCY_PROTOCOL.warmupPerLength.forward; i += 1) forward();
    const forwardSamples = Array.from({ length: LATENCY_PROTOCOL.repetitionsPerLength.forward }, () => time(forward));
    for (let i = 0; i < LATENCY_PROTOCOL.warmupPerLength.scoreAndExplain; i += 1) explain();
    const explainSamples = Array.from({ length: LATENCY_PROTOCOL.repetitionsPerLength.scoreAndExplain }, () => time(explain));
    const forwardPasses = 32 + historyLength; // 2^5 coalitions + one occlusion per earlier transaction
    return { historyLength, forwardPassesInScoreAndExplain: forwardPasses, forward: summarize(forwardSamples), scoreAndExplain: summarize(explainSamples) };
  });

  const cpus = os.cpus();
  const sourceFiles = ["lib/ml/transformer.ts", "lib/ml/explain.ts", "lib/ml/accountSequence.ts", "lib/server/ml/modelRegistry.ts", "scripts/ml/runtime-latency.eval.ts"];
  const manifest = {
    experiment_id: "sparkov-fyp-evaluation-v1",
    part: "E6 runtime latency",
    status: "COMPLETE",
    completed_at: new Date().toISOString(),
    model: { version: active.modelVersion, file_sha256: active.fileSha256, config: loaded.bundle.config },
    protocol: LATENCY_PROTOCOL,
    environment: {
      node: process.version,
      v8: process.versions.v8,
      platform: `${os.platform()} ${os.release()} ${os.arch()}`,
      cpu_model: cpus[0]?.model ?? "unknown",
      logical_cpus: cpus.length,
      total_memory_gib: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
      runner: "vitest (pool forks, one file), single-threaded JavaScript, no WebAssembly or native code",
    },
    source_sha256: Object.fromEntries(sourceFiles.map((file) => [file, createHash("sha256").update(readFileSync(file)).digest("hex")])),
    model_load_and_verify: summarize(loadSamples),
    by_history_length: byLength,
  };
  writeFileSync(path.join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  expect(byLength).toHaveLength(MAX_HISTORY);
});

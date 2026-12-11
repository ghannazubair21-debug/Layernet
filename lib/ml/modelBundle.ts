/**
 * Serving bundle of a trained account-history Transformer
 * (`layernet.serving-bundle.v1`, written by ml/src/layernet_ml/account_transformer.py).
 *
 * The bundle carries the weights, the architecture configuration, the
 * validation-selected calibration and thresholds, the attribution reference
 * token, the eligibility contract and a SHA-256 over the canonical weight
 * bytes. Nothing in it is computed in the application.
 */
import { z } from "zod";
import { FEATURE_COUNT, FEATURE_NAMES, FEATURE_SCHEMA_VERSION, SEQUENCE_LENGTH } from "./accountSequence";

const finite = z.number().finite();

export const TransformerConfigSchema = z.object({
  feature_count: z.literal(FEATURE_COUNT),
  sequence_length: z.literal(SEQUENCE_LENGTH),
  model_width: z.number().int().positive(),
  heads: z.number().int().positive(),
  layers: z.number().int().positive(),
  feedforward_width: z.number().int().positive(),
  dropout: z.literal(0),
}).refine((config) => config.model_width % config.heads === 0, "model_width must be divisible by heads");
export type TransformerConfig = z.infer<typeof TransformerConfigSchema>;

export const ServingBundleSchema = z.object({
  format: z.literal("layernet.serving-bundle.v1"),
  architecture: z.literal("layernet-account-transformer.v1"),
  featureSchemaVersion: z.literal(FEATURE_SCHEMA_VERSION),
  featureNames: z.array(z.string()).refine(
    (names) => names.length === FEATURE_NAMES.length && names.every((name, index) => name === FEATURE_NAMES[index]),
    "Feature names do not match this application's feature schema.",
  ),
  config: TransformerConfigSchema,
  weights: z.array(z.object({ name: z.string().min(1), shape: z.array(z.number().int().positive()).min(1), values: z.array(finite) })),
  weightsSha256: z.string().regex(/^[0-9a-f]{64}$/),
  modelVersion: z.string().min(1).max(80),
  calibration: z.object({ a: finite, b: finite }),
  thresholds: z.object({ review: finite.min(0).max(1), block: finite.min(0).max(1).nullable() }),
  referenceToken: z.array(finite).length(FEATURE_COUNT),
  eligibility: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    types: z.array(z.string().min(1)).min(1),
    channels: z.record(z.string(), z.enum(["pos", "web", "unknown"])),
    requires_account_reference: z.boolean(),
    max_history: z.number().int().positive(),
  }),
  evaluationSummary: z.record(z.string(), z.union([z.string(), finite, z.null()])),
  limitations: z.array(z.string().min(1)),
}).superRefine((bundle, ctx) => {
  for (const weight of bundle.weights) {
    const size = weight.shape.reduce((product, value) => product * value, 1);
    if (size !== weight.values.length) ctx.addIssue({ code: "custom", path: ["weights"], message: `${weight.name} has ${weight.values.length} values for shape ${weight.shape.join("x")}.` });
  }
  if (bundle.thresholds.block !== null && bundle.thresholds.block < bundle.thresholds.review) {
    ctx.addIssue({ code: "custom", path: ["thresholds"], message: "The block threshold cannot be below the review threshold." });
  }
});
export type ServingBundle = z.infer<typeof ServingBundleSchema>;

/** Named weight matrices as flat Float64Arrays with their shapes. */
export type WeightMap = ReadonlyMap<string, { shape: readonly number[]; values: Float64Array }>;

export function weightMap(bundle: ServingBundle): WeightMap {
  return new Map(bundle.weights.map((weight) => [weight.name, { shape: weight.shape, values: Float64Array.from(weight.values) }]));
}

/** JSON with sorted keys and no spaces, matching Python's json.dumps(sort_keys=True, separators=(",", ":")). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  if (typeof value === "number") return pythonFloat(value);
  return JSON.stringify(value);
}

/** Python's repr for the float values that can appear in a config (dropout 0.0). */
function pythonFloat(value: number): string {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${text}.0`;
}

/**
 * The bytes the bundle's weightsSha256 covers: canonical config JSON, then for
 * each weight its UTF-8 name, uint32 LE shape and float64 LE values.
 * The caller hashes them (node:crypto on the server).
 */
export function canonicalWeightBytes(bundle: Pick<ServingBundle, "config" | "weights">): Uint8Array[] {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [encoder.encode(canonicalJsonWithFloatDropout(bundle.config))];
  for (const weight of bundle.weights) {
    parts.push(encoder.encode(weight.name));
    const shape = new DataView(new ArrayBuffer(4 * weight.shape.length));
    weight.shape.forEach((dimension, index) => shape.setUint32(4 * index, dimension, true));
    parts.push(new Uint8Array(shape.buffer));
    const values = new DataView(new ArrayBuffer(8 * weight.values.length));
    weight.values.forEach((value, index) => values.setFloat64(8 * index, value, true));
    parts.push(new Uint8Array(values.buffer));
  }
  return parts;
}

/** dropout is serialised by Python as the float 0.0; every other config value is an int. */
function canonicalJsonWithFloatDropout(config: TransformerConfig): string {
  const json = canonicalJson({ ...config, dropout: 0 });
  return json.replace('"dropout":0', '"dropout":0.0');
}

export { canonicalJson as _canonicalJsonForTests };

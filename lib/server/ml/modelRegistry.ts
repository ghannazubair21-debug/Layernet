
/**
 * Loads the deployed account-history Transformer.
 *
 * `models/account-transformer/active.json` names the serving bundle and pins
 * the SHA-256 of its file bytes. A bundle is used only if the file hash
 * matches the pin, the bundle validates against ServingBundleSchema, and the
 * digest of its canonical weight bytes equals its own weightsSha256. Any
 * failure leaves the model unavailable (with a reason); there is no fallback
 * scorer.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { LoadedModel } from "@/lib/ml/explain";
import { ServingBundleSchema, canonicalWeightBytes, weightMap } from "@/lib/ml/modelBundle";

export const MODEL_ROOT = path.join(process.cwd(), "models", "account-transformer");

const ActivePointerSchema = z.object({
  modelVersion: z.string().min(1).max(80),
  bundle: z.string().regex(/^[a-z0-9][a-z0-9.+-]*\/model\.json$/, "bundle must be <directory>/model.json"),
  fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

export type ModelLoadResult = { ok: true; model: LoadedModel } | { ok: false; reason: string };

export class ModelIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelIntegrityError";
  }
}

const sha256 = (parts: readonly Uint8Array[]) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};

/** Parses and verifies a bundle from its exact file bytes. Throws ModelIntegrityError. */
export function verifyBundle(bytes: Uint8Array, expectedFileSha256: string, expectedVersion: string): LoadedModel {
  const fileSha256 = sha256([bytes]);
  if (fileSha256 !== expectedFileSha256) throw new ModelIntegrityError("The model file does not match its pinned SHA-256.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ModelIntegrityError("The model file is not valid JSON.");
  }
  const result = ServingBundleSchema.safeParse(parsed);
  if (!result.success) throw new ModelIntegrityError(`The model file is not a valid serving bundle (${result.error.issues[0]?.message ?? "invalid"}).`);
  const bundle = result.data;
  if (bundle.modelVersion !== expectedVersion) throw new ModelIntegrityError("The model file's version does not match active.json.");
  if (sha256(canonicalWeightBytes(bundle)) !== bundle.weightsSha256) throw new ModelIntegrityError("The model weights do not match their recorded digest.");
  return { bundle, forward: { config: bundle.config, weights: weightMap(bundle) }, artifactSha256: fileSha256 };
}

let cached: Promise<ModelLoadResult> | null = null;

async function load(root: string): Promise<ModelLoadResult> {
  let pointerText: string;
  try {
    pointerText = await readFile(path.join(root, "active.json"), "utf8");
  } catch {
    return { ok: false, reason: "No trained model is deployed on this server." };
  }
  try {
    const pointer = ActivePointerSchema.parse(JSON.parse(pointerText));
    const bytes = await readFile(path.join(root, ...pointer.bundle.split("/")));
    return { ok: true, model: verifyBundle(bytes, pointer.fileSha256, pointer.modelVersion) };
  } catch (error) {
    const reason = error instanceof ModelIntegrityError ? error.message : "The deployed model could not be loaded.";
    console.error(`[layernet:model] model unavailable (${error instanceof Error ? error.name : "unknown"}).`);
    return { ok: false, reason };
  }
}

/** The active model, loaded and verified once per server instance. */
export function loadActiveModel(): Promise<ModelLoadResult> {
  cached ??= load(MODEL_ROOT);
  return cached;
}

/** Tests only: load from another root, bypassing the cache. */
export function loadModelFrom(root: string): Promise<ModelLoadResult> {
  return load(root);
}

/** Tests only. */
export function resetModelCache(): void {
  cached = null;
}

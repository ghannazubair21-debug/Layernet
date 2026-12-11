/**
 * The UNTRAINED test-fixture bundle (random weights) loaded through the same
 * integrity checks as a deployed model. For automated tests only.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { verifyBundle, type ModelLoadResult } from "../modelRegistry";

export const TEST_BUNDLE_PATH = path.join(process.cwd(), "lib", "ml", "__tests__", "fixtures", "test-bundle.json");

export function loadTestModel(): ModelLoadResult {
  const bytes = readFileSync(TEST_BUNDLE_PATH);
  const sha = createHash("sha256").update(bytes).digest("hex");
  return { ok: true, model: verifyBundle(bytes, sha, "test-fixture-untrained-v1") };
}

export const UNAVAILABLE_MODEL: ModelLoadResult = { ok: false, reason: "No trained model is deployed on this server." };

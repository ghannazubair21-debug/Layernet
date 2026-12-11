/**
 * For vi.mock factories of "@/lib/server/ml/modelRegistry": builds the
 * UNTRAINED test-fixture model with the real registry's integrity check,
 * passed in as `verifyBundle` (importing the registry here would deadlock
 * the mock). Tests only.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { LoadedModel } from "@/lib/ml/explain";

export function deployedTestModel(verifyBundle: (bytes: Uint8Array, sha256: string, version: string) => LoadedModel): LoadedModel {
  const bytes = readFileSync(path.join(process.cwd(), "lib", "ml", "__tests__", "fixtures", "test-bundle.json"));
  return verifyBundle(bytes, createHash("sha256").update(bytes).digest("hex"), "test-fixture-untrained-v1");
}

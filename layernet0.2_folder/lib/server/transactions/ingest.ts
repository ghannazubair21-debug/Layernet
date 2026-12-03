/**
 * Server-side ingest of one manually entered transaction: validate,
 * pseudonymise account/device references, score with the existing rules
 * baseline v1.1, and persist the immutable fact and its assessment in a single
 * database transaction. Adapted from the main project's
 * lib/server/transactions/ingest.ts (workspace → owner).
 *
 * The client never supplies a score: the stored assessment is always computed
 * here, on the server, from the stored inputs.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { Database } from "@/lib/server/db/database";
import {
  appendRiskAssessment,
  assertStorableAmount,
  insertTransactionFact,
  type RiskAssessment,
  type TransactionFact,
} from "@/lib/server/db/repository";
import { TransactionInputSchema } from "@/lib/validation/transaction";

/** Identifies the exact inputs the rules baseline scores. */
export const RULES_INPUT_SCHEMA_VERSION = "layernet.rules-input.v1";
export const RULES_ASSESSOR = { kind: "rules", name: "LayerNet rules baseline", version: "1.1" } as const;
export const MIN_PSEUDONYM_KEY_LENGTH = 32;

/** A keyed, non-reversible reference. The raw value is never stored. */
export function pseudonymize(kind: "account" | "device", raw: string, key: string): string {
  return `hmac1:${createHmac("sha256", key).update(`${kind}\u0000${raw}`).digest("hex")}`;
}

export type IngestResult =
  | { status: "created"; fact: TransactionFact; assessment: RiskAssessment; notices: string[] }
  | { status: "duplicate"; existingId: string };

/** Throws ZodError (invalid input) or UnstorableAmountError (amount cannot be stored exactly). */
export async function ingestManualTransaction(
  db: Database,
  ownerId: string,
  raw: unknown,
  options: { pseudonymKey?: string; now?: Date } = {},
): Promise<IngestResult> {
  const input = TransactionInputSchema.parse(raw);
  assertStorableAmount(input.amount);
  const now = options.now ?? new Date();
  const notices: string[] = [];

  const key = options.pseudonymKey ?? process.env.LAYERNET_PSEUDONYM_KEY;
  const keyUsable = typeof key === "string" && key.length >= MIN_PSEUDONYM_KEY_LENGTH;
  const reference = (kind: "account" | "device", value: string | null): string | null => {
    if (value === null) return null;
    if (keyUsable) return pseudonymize(kind, value, key);
    notices.push(`The ${kind} ID was not stored: pseudonymisation is not configured on this server (run "npm run setup").`);
    return null;
  };

  const fact: TransactionFact = {
    id: randomUUID(),
    ownerId,
    sourceTransactionId: input.sourceTransactionId,
    eventTime: input.eventTime,
    amount: input.amount,
    currency: input.currency,
    type: input.type,
    accountRef: reference("account", input.accountRef),
    channel: input.channel,
    location: input.location,
    deviceRef: reference("device", input.deviceRef),
    ingestedAt: now.toISOString(),
  };

  // Exactly the fields the rules baseline reads, in a fixed order, hashed for reproducibility.
  const rulesInput = {
    transactionId: fact.sourceTransactionId,
    timestamp: fact.eventTime,
    amount: fact.amount,
    currency: fact.currency,
    type: fact.type,
    channel: fact.channel ?? undefined,
    location: fact.location ?? undefined,
  };
  const result = analyzeTransaction(rulesInput);
  const inputSha256 = createHash("sha256")
    .update(JSON.stringify([RULES_INPUT_SCHEMA_VERSION, rulesInput.transactionId, rulesInput.timestamp, rulesInput.amount,
      rulesInput.currency, rulesInput.type, rulesInput.channel ?? null, rulesInput.location ?? null]))
    .digest("hex");

  return db.transaction(async (tx) => {
    const inserted = await insertTransactionFact(tx, fact);
    if (inserted.status === "duplicate") return { status: "duplicate", existingId: inserted.existingId };
    const assessment = await appendRiskAssessment(tx, ownerId, {
      id: randomUUID(),
      transactionId: inserted.fact.id,
      assessor: { ...RULES_ASSESSOR },
      featureSchemaVersion: RULES_INPUT_SCHEMA_VERSION,
      inputSha256,
      score: result.riskScore,
      scoreMin: 0,
      scoreMax: 100,
      decision: result.decision,
      factors: result.factors,
      limitations: result.limitations,
      assessedAt: now.toISOString(),
    });
    return { status: "created", fact: inserted.fact, assessment, notices: [...new Set(notices)] };
  });
}

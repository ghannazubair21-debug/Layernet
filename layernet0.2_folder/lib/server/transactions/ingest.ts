/**
 * Server-side ingest of transactions: validate, pseudonymise account/device
 * references, score with the existing rules baseline v1.1, and persist the
 * immutable fact and its assessment. Adapted from the main project's
 * lib/server/transactions/ingest.ts (workspace → owner).
 *
 * This module is the ONLY place a stored score is produced. The single-entry
 * form and bulk ingestion (CSV/JSON uploads and the external API) both call
 * prepareTransaction(), so every path scores identically. A client never
 * supplies a score: it is always computed here from the stored inputs.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { Database } from "@/lib/server/db/database";
import {
  appendRiskAssessment,
  assertStorableAmount,
  insertTransactionFact,
  type FactProvenance,
  type RiskAssessment,
  type TransactionFact,
} from "@/lib/server/db/repository";
import { TransactionInputSchema, type ValidTransactionInput } from "@/lib/validation/transaction";

/** Identifies the exact inputs the rules baseline scores. */
export const RULES_INPUT_SCHEMA_VERSION = "layernet.rules-input.v1";
export const RULES_ASSESSOR = { kind: "rules", name: "LayerNet rules baseline", version: "1.1" } as const;
export const MIN_PSEUDONYM_KEY_LENGTH = 32;

/** A keyed, non-reversible reference. The raw value is never stored. */
export function pseudonymize(kind: "account" | "device", raw: string, key: string): string {
  return `hmac1:${createHmac("sha256", key).update(`${kind}\u0000${raw}`).digest("hex")}`;
}

/** A validated input whose account/device IDs have been replaced by pseudonyms (or dropped). */
export type PseudonymisedInput = Omit<ValidTransactionInput, "accountRef" | "deviceRef"> & {
  accountRef: string | null;
  deviceRef: string | null;
};

export function missingKeyNotice(kind: "account" | "device"): string {
  return `The ${kind} ID was not stored: pseudonymisation is not configured on this server (run "npm run setup").`;
}

export function usablePseudonymKey(key: string | undefined = process.env.LAYERNET_PSEUDONYM_KEY): string | undefined {
  return typeof key === "string" && key.length >= MIN_PSEUDONYM_KEY_LENGTH ? key : undefined;
}

/** Replaces raw account/device IDs with keyed pseudonyms. Without a usable key they are dropped, with a notice. */
export function pseudonymiseInput(
  input: ValidTransactionInput,
  key: string | undefined,
): { input: PseudonymisedInput; notices: string[] } {
  const notices: string[] = [];
  const usable = usablePseudonymKey(key);
  const reference = (kind: "account" | "device", value: string | null): string | null => {
    if (value === null) return null;
    if (usable) return pseudonymize(kind, value, usable);
    notices.push(missingKeyNotice(kind));
    return null;
  };
  return {
    input: { ...input, accountRef: reference("account", input.accountRef), deviceRef: reference("device", input.deviceRef) },
    notices,
  };
}

export type PreparedTransaction = {
  fact: TransactionFact;
  assessment: Omit<RiskAssessment, "recordedAt" | "scoreSemantics">;
};

/**
 * Builds the fact and its rules assessment for one pseudonymised input: the
 * authoritative scoring step for every ingestion path.
 */
export function prepareTransaction(ownerId: string, input: PseudonymisedInput, now: Date): PreparedTransaction {
  assertStorableAmount(input.amount);
  const fact: TransactionFact = {
    id: randomUUID(),
    ownerId,
    sourceTransactionId: input.sourceTransactionId,
    eventTime: input.eventTime,
    amount: input.amount,
    currency: input.currency,
    type: input.type,
    accountRef: input.accountRef,
    channel: input.channel,
    location: input.location,
    deviceRef: input.deviceRef,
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

  return {
    fact,
    assessment: {
      id: randomUUID(),
      transactionId: fact.id,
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
    },
  };
}

export type PersistResult =
  | { status: "created"; fact: TransactionFact; assessment: RiskAssessment }
  | { status: "duplicate"; existingId: string };

/** Writes one prepared fact and its assessment. Call inside a database transaction. */
export async function persistPrepared(tx: Database, prepared: PreparedTransaction, provenance: FactProvenance): Promise<PersistResult> {
  const inserted = await insertTransactionFact(tx, prepared.fact, provenance);
  if (inserted.status === "duplicate") return { status: "duplicate", existingId: inserted.existingId };
  const assessment = await appendRiskAssessment(tx, prepared.fact.ownerId, { ...prepared.assessment, transactionId: inserted.fact.id });
  return { status: "created", fact: inserted.fact, assessment };
}

export type IngestResult =
  | { status: "created"; fact: TransactionFact; assessment: RiskAssessment; notices: string[] }
  | { status: "duplicate"; existingId: string };

/** One manually entered transaction. Throws ZodError (invalid input) or UnstorableAmountError. */
export async function ingestManualTransaction(
  db: Database,
  ownerId: string,
  raw: unknown,
  options: { pseudonymKey?: string; now?: Date } = {},
): Promise<IngestResult> {
  const valid = TransactionInputSchema.parse(raw);
  assertStorableAmount(valid.amount);
  const { input, notices } = pseudonymiseInput(valid, options.pseudonymKey ?? process.env.LAYERNET_PSEUDONYM_KEY);
  const prepared = prepareTransaction(ownerId, input, options.now ?? new Date());
  const result = await db.transaction((tx) => persistPrepared(tx, prepared, { kind: "manual-entry", enteredBy: ownerId }));
  return result.status === "duplicate" ? result : { ...result, notices: [...new Set(notices)] };
}

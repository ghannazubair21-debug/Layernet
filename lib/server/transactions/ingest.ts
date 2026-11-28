/**
 * Server-side ingest of one manually entered transaction: validate, pseudonymize
 * references (D4), score with the rules baseline on the server, and persist the
 * immutable fact and its first assessment in a single database transaction.
 *
 * The client never supplies a score: whatever the browser computed for display,
 * the stored assessment is recomputed here from the stored inputs.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import type { RiskAssessment, TransactionFact } from "@/lib/domain/contracts";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import type { Database } from "@/lib/server/db/database";
import { appendRiskAssessment, assertStorableAmount, insertTransactionFact } from "@/lib/server/db/repository";

/** Identifies the exact inputs the rules baseline scores (see rulesInput below). */
export const RULES_INPUT_SCHEMA_VERSION = "layernet.rules-input.v1";
export const RULES_ASSESSOR = { kind: "rules", name: "LayerNet rules baseline", version: "1.1" } as const;

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => (value ? value : null));

/** What a client may send. Scores, decisions and provenance are never accepted from the client. */
export const TransactionInputSchema = z.object({
  sourceTransactionId: z.string().trim().min(1).max(128),
  /** Any ISO 8601 date-time with an explicit offset; stored as UTC. */
  eventTime: z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString()),
  amount: z.number().finite().nonnegative(),
  /** Required for new entries (only legacy imports may lack a currency). No FX conversion is applied. */
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter ISO 4217 code such as USD or PKR."),
  type: z.string().trim().min(1).max(40),
  channel: optionalText(40),
  location: optionalText(200),
  accountRef: optionalText(256),
  deviceRef: optionalText(256),
}).strict();
export type TransactionInput = z.input<typeof TransactionInputSchema>;

/** A keyed, non-reversible reference (D4). The raw value is never stored. */
export function pseudonymize(kind: "account" | "device", raw: string, key: string): string {
  return `hmac1:${createHmac("sha256", key).update(`${kind}\u0000${raw}`).digest("hex")}`;
}

export const MIN_PSEUDONYM_KEY_LENGTH = 32;

export type IngestResult =
  | { status: "created"; fact: TransactionFact; assessment: RiskAssessment; notices: string[] }
  | { status: "duplicate"; existingId: string };

/**
 * Records a new transaction for `workspaceId`, entered by `userId`.
 * Throws ZodError (bad input) or UnstorableAmountError (amount cannot be stored exactly).
 */
export async function ingestManualTransaction(
  db: Database,
  context: { workspaceId: string; userId: string },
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
    notices.push(`The ${kind} reference was not stored: pseudonymization is not configured on this server.`);
    return null;
  };

  const fact: TransactionFact = {
    id: randomUUID(),
    workspaceId: context.workspaceId,
    sourceTransactionId: input.sourceTransactionId,
    eventTime: input.eventTime,
    amount: input.amount,
    currency: input.currency,
    type: input.type,
    accountRef: reference("account", input.accountRef),
    channel: input.channel,
    location: input.location,
    deviceRef: reference("device", input.deviceRef),
    provenance: { kind: "manual-entry", enteredBy: context.userId },
    ingestedAt: now.toISOString(),
  };

  // Exactly the fields the rules baseline reads, in a fixed order, hashed for reproducibility.
  const rulesInput = {
    transactionId: fact.sourceTransactionId,
    timestamp: fact.eventTime,
    amount: fact.amount,
    currency: fact.currency ?? undefined,
    type: fact.type,
    channel: fact.channel ?? undefined,
    location: fact.location ?? undefined,
  };
  const result = analyzeTransaction(rulesInput);
  const inputSha256 = createHash("sha256")
    .update(JSON.stringify([RULES_INPUT_SCHEMA_VERSION, rulesInput.transactionId, rulesInput.timestamp, rulesInput.amount,
      rulesInput.currency ?? null, rulesInput.type, rulesInput.channel ?? null, rulesInput.location ?? null]))
    .digest("hex");

  return db.transaction(async (tx) => {
    const inserted = await insertTransactionFact(tx, fact);
    if (inserted.status === "duplicate") return { status: "duplicate", existingId: inserted.existingId };
    const assessment = await appendRiskAssessment(tx, {
      id: randomUUID(),
      workspaceId: fact.workspaceId,
      transactionId: inserted.fact.id,
      assessor: { ...RULES_ASSESSOR },
      mode: "primary",
      featureSchemaVersion: RULES_INPUT_SCHEMA_VERSION,
      inputSha256,
      score: result.riskScore,
      scoreScale: { min: 0, max: 100 },
      scoreSemantics: "uncalibrated-heuristic",
      calibrationRef: null,
      threshold: null,
      decision: result.decision,
      factors: result.factors,
      limitations: result.limitations,
      assessedAt: now.toISOString(),
      recordedAt: now.toISOString(),
      legacyImport: false,
    });
    return { status: "created", fact: inserted.fact, assessment, notices: [...new Set(notices)] };
  });
}

/**
 * Server-side ingest of one manually entered transaction: validate,
 * pseudonymize references (D4), store the immutable fact, and score it with
 * the deployed account-history Transformer against the account's earlier
 * stored transactions — all in one database transaction.
 *
 * The client never supplies a score. If the model is not deployed, fails its
 * integrity check, or the transaction is outside the model's input contract,
 * the fact is still stored but no assessment is written, and the response
 * says why ("unavailable"). The rules baseline is not used for new
 * assessments and is not a fallback.
 */
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import type { RiskAssessment, TransactionFact } from "@/lib/domain/contracts";
import type { Database } from "@/lib/server/db/database";
import { appendRiskAssessment, assertStorableAmount, insertTransactionFact } from "@/lib/server/db/repository";
import { assessWithModel } from "@/lib/server/ml/modelAssessment";
import { loadActiveModel, type ModelLoadResult } from "@/lib/server/ml/modelRegistry";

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

/** What happened to model scoring for a stored fact. */
export type ModelStatus =
  | { status: "scored"; modelVersion: string }
  | { status: "unavailable"; modelVersion: string | null; reasons: string[] };

export type IngestResult =
  | { status: "created"; fact: TransactionFact; assessment: RiskAssessment | null; model: ModelStatus; notices: string[] }
  | { status: "duplicate"; existingId: string };

/**
 * The immutable fact for one validated input. Account and device references
 * are stored only as pseudonyms; without a usable key they are dropped and
 * `onDropped` is told which one.
 */
export function toFact(
  input: z.output<typeof TransactionInputSchema>,
  context: { workspaceId: string; provenance: TransactionFact["provenance"]; key: string | undefined; now: Date },
  onDropped: (kind: "account" | "device") => void,
): TransactionFact {
  const key = context.key;
  const keyUsable = typeof key === "string" && key.length >= MIN_PSEUDONYM_KEY_LENGTH;
  const reference = (kind: "account" | "device", value: string | null): string | null => {
    if (value === null) return null;
    if (keyUsable) return pseudonymize(kind, value, key);
    onDropped(kind);
    return null;
  };
  return {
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
    provenance: context.provenance,
    ingestedAt: context.now.toISOString(),
  };
}

/**
 * Records a new transaction for `workspaceId`, entered by `userId`.
 * Throws ZodError (bad input) or UnstorableAmountError (amount cannot be stored exactly).
 */
export async function ingestManualTransaction(
  db: Database,
  context: { workspaceId: string; userId: string },
  raw: unknown,
  options: { pseudonymKey?: string; now?: Date; model?: ModelLoadResult } = {},
): Promise<IngestResult> {
  const input = TransactionInputSchema.parse(raw);
  assertStorableAmount(input.amount);
  const now = options.now ?? new Date();
  const notices: string[] = [];

  const fact = toFact(
    input,
    {
      workspaceId: context.workspaceId,
      provenance: { kind: "manual-entry", enteredBy: context.userId },
      key: options.pseudonymKey ?? process.env.LAYERNET_PSEUDONYM_KEY,
      now,
    },
    (kind) => notices.push(`The ${kind} reference was not stored: pseudonymization is not configured on this server.`),
  );

  const loaded = options.model ?? (await loadActiveModel());

  return db.transaction(async (tx) => {
    const inserted = await insertTransactionFact(tx, fact);
    if (inserted.status === "duplicate") return { status: "duplicate", existingId: inserted.existingId };
    const outcome = await assessWithModel(tx, inserted.fact, loaded, now);
    if (outcome.status === "unavailable") {
      return {
        status: "created",
        fact: inserted.fact,
        assessment: null,
        model: { status: "unavailable", modelVersion: outcome.modelVersion, reasons: outcome.reasons },
        notices: [...new Set(notices)],
      };
    }
    const assessment = await appendRiskAssessment(tx, outcome.assessment);
    return {
      status: "created",
      fact: inserted.fact,
      assessment,
      model: { status: "scored", modelVersion: outcome.modelVersion },
      notices: [...new Set(notices)],
    };
  });
}

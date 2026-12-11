/**
 * Maps one browser-local history record (lib/transactionStorage.ts shape) into
 * the v1 domain contract. Used only by an explicit, user-initiated import —
 * local history is never uploaded automatically.
 *
 * Honesty rules: the local record never stored the scoring method/version,
 * scoring time or input payload, so those are marked unknown rather than
 * guessed. Records saved before currency capture have no currency; it maps
 * to null (never assumed PKR or USD). A recorded ISO code is passed through. The local `status` was derived from the rules
 * decision (it never meant a human reviewed anything), so it maps to an
 * assessment decision and never to a case or disposition.
 *
 * Only a historical rules score is carried over (as a legacy assessment). A
 * model score computed in the browser-local dev mode is never trusted: the
 * server re-scores imported facts with the deployed model instead.
 */
import { isCurrencyCode } from "../currency";
import type { Transaction } from "../types";
import {
  RiskAssessmentSchema,
  TransactionFactSchema,
  type RiskAssessment,
  type TransactionFact,
} from "./contracts";

export const LEGACY_RULES_ASSESSOR = {
  kind: "rules",
  name: "LayerNet rules baseline",
  version: "unrecorded-legacy",
} as const;

const LEGACY_LIMITATION =
  "Imported from browser-local history: the original scoring version, scoring time, and inputs were not recorded.";

export type LegacyImportContext = {
  workspaceId: string;
  importedBy: string;
  importBatchId: string;
  /** Injected for determinism and testability. */
  newId: () => string;
  now: () => string;
};

export type LegacyImportResult =
  | { ok: true; fact: TransactionFact; assessment: RiskAssessment | null }
  | { ok: false; sourceTransactionId: string; error: string };

export function mapLegacyLocalRecord(record: Transaction, context: LegacyImportContext): LegacyImportResult {
  const recordedAt = context.now();
  const factCandidate = {
    id: context.newId(),
    workspaceId: context.workspaceId,
    sourceTransactionId: record.transactionId,
    eventTime: record.timestamp,
    amount: record.amount,
    currency: isCurrencyCode(record.currency) ? record.currency : null,
    type: record.type,
    accountRef: record.accountId?.trim() || null,
    channel: record.channel?.trim() || null,
    location: record.location?.trim() || null,
    deviceRef: (record.deviceId ?? record.deviceInfo?.id)?.trim() || null,
    provenance: { kind: "legacy-local-import", importedBy: context.importedBy, importBatchId: context.importBatchId },
    ingestedAt: recordedAt,
  };
  const fact = TransactionFactSchema.safeParse(factCandidate);
  if (!fact.success) {
    return { ok: false, sourceTransactionId: record.transactionId, error: fact.error.issues[0]?.message ?? "Invalid transaction." };
  }

  const legacy = record.assessment?.assessorKind === "rules" ? record.assessment : null;
  if (legacy === null) return { ok: true, fact: fact.data, assessment: null };

  const assessment = RiskAssessmentSchema.safeParse({
    id: context.newId(),
    workspaceId: context.workspaceId,
    transactionId: fact.data.id,
    assessor: LEGACY_RULES_ASSESSOR,
    mode: "primary",
    featureSchemaVersion: "unrecorded-legacy",
    inputSha256: null,
    score: legacy.score,
    scoreScale: { min: 0, max: 100 },
    scoreSemantics: "uncalibrated-heuristic",
    calibrationRef: null,
    threshold: null,
    decision: legacy.decision,
    factors: [],
    limitations: [LEGACY_LIMITATION],
    assessedAt: null,
    recordedAt,
    legacyImport: true,
  });
  if (!assessment.success) {
    return { ok: false, sourceTransactionId: record.transactionId, error: assessment.error.issues[0]?.message ?? "Invalid assessment." };
  }

  return { ok: true, fact: fact.data, assessment: assessment.data };
}

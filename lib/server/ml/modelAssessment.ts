/**
 * The one scoring engine for new assessments: the deployed account-history
 * Transformer. Builds the model input from the stored fact and the account's
 * strictly earlier stored facts, scores it, explains it, and returns an
 * assessment ready to append — or a clear "unavailable" outcome with reasons.
 * There is no rules fallback.
 */
import { createHash, randomUUID } from "node:crypto";
import type { RiskAssessmentInput, TransactionFact } from "@/lib/domain/contracts";
import { FEATURE_SCHEMA_VERSION, MAX_HISTORY, type SequenceEvent } from "@/lib/ml/accountSequence";
import { countReasons, toModelEvent } from "@/lib/ml/eligibility";
import { explanationFactors, scoreAndExplain, type HistoryInput, type LoadedModel, type ModelScore } from "@/lib/ml/explain";
import type { Database } from "@/lib/server/db/database";
import { listPriorFactsForAccount } from "@/lib/server/db/repository";
import type { ModelLoadResult } from "./modelRegistry";

export const MODEL_FAMILY = "temporal-transformer" as const;

export type ModelOutcome =
  | { status: "scored"; assessment: RiskAssessmentInput; score: ModelScore; modelVersion: string }
  | { status: "unavailable"; reasons: string[]; modelVersion: string | null };

/** Exactly what was scored, in a fixed order, for the assessment's inputSha256. */
export function modelInputSha256(modelVersion: string, current: SequenceEvent, history: readonly HistoryInput[]): string {
  const payload = JSON.stringify([
    FEATURE_SCHEMA_VERSION,
    modelVersion,
    [current.time, current.amount, current.channel],
    history.map((event) => [event.sourceTransactionId, event.time, event.amount, event.channel]),
  ]);
  return createHash("sha256").update(payload).digest("hex");
}

/** Pure part: score a mapped current event against already-filtered history. */
export function buildModelAssessment(
  model: LoadedModel,
  fact: TransactionFact,
  current: SequenceEvent,
  history: readonly HistoryInput[],
  context: { historyAvailable: number; historyExcluded: Array<{ reason: string; count: number }> },
  now: Date,
): Extract<ModelOutcome, { status: "scored" }> {
  const used = history.slice(-MAX_HISTORY);
  const score = scoreAndExplain(model, current, used, context);
  const { bundle } = model;
  const limitations = [...bundle.limitations];
  for (const excluded of context.historyExcluded) {
    limitations.push(`${excluded.count} earlier record(s) of this account were not used as history: ${excluded.reason}`);
  }
  if (context.historyAvailable - context.historyExcluded.reduce((sum, item) => sum + item.count, 0) > MAX_HISTORY) {
    limitations.push(`Only the ${MAX_HISTORY} most recent eligible earlier transactions are model inputs.`);
  }
  const assessment: RiskAssessmentInput = {
    id: randomUUID(),
    workspaceId: fact.workspaceId,
    transactionId: fact.id,
    assessor: { kind: "model", family: MODEL_FAMILY, modelVersion: bundle.modelVersion, artifactSha256: model.artifactSha256 },
    mode: "primary",
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    inputSha256: modelInputSha256(bundle.modelVersion, current, used),
    score: score.probability,
    scoreScale: { min: 0, max: 1 },
    // Platt-calibrated on synthetic validation data only: not a calibrated probability for real traffic.
    scoreSemantics: "uncalibrated-model-score",
    calibrationRef: null,
    threshold: bundle.thresholds.review,
    decision: score.decision,
    factors: explanationFactors(score).map((line) => line.slice(0, 500)),
    limitations: limitations.slice(0, 20).map((line) => line.slice(0, 500)),
    assessedAt: now.toISOString(),
    recordedAt: now.toISOString(),
    legacyImport: false,
    explanation: score.explanation,
  };
  return { status: "scored", assessment, score, modelVersion: bundle.modelVersion };
}

/**
 * Scores a stored fact with the deployed model, reading the account's earlier
 * facts from `db` (pass the open transaction so history is consistent).
 */
export async function assessWithModel(db: Database, fact: TransactionFact, loaded: ModelLoadResult, now: Date): Promise<ModelOutcome> {
  if (!loaded.ok) return { status: "unavailable", reasons: [loaded.reason], modelVersion: null };
  const { model } = loaded;
  const version = model.bundle.modelVersion;
  const reasons: string[] = [];
  const mapped = toModelEvent(fact, model.bundle.eligibility);
  if (!mapped.ok) reasons.push(...mapped.reasons);
  if (model.bundle.eligibility.requires_account_reference && fact.accountRef === null) {
    reasons.push("The model scores a transaction against its account's earlier transactions, so it needs an account reference (stored only as a pseudonym).");
  }
  if (!mapped.ok || reasons.length > 0) return { status: "unavailable", reasons, modelVersion: version };

  const prior = fact.accountRef ? await listPriorFactsForAccount(db, fact.workspaceId, fact.accountRef, fact.eventTime) : [];
  const history: HistoryInput[] = [];
  const excluded: string[] = [];
  for (const earlier of prior) {
    if (earlier.id === fact.id) continue;
    const event = toModelEvent(earlier, model.bundle.eligibility);
    if (event.ok) history.push({ ...event.event, sourceTransactionId: earlier.sourceTransactionId });
    else excluded.push(event.reasons.join(" "));
  }
  return buildModelAssessment(model, fact, mapped.event, history, {
    historyAvailable: prior.length,
    historyExcluded: countReasons(excluded),
  }, now);
}

/** Why a stored fact without a primary assessment is unscored, as far as the current model's contract can tell. */
export function unscoredReasons(fact: TransactionFact, loaded: ModelLoadResult): { modelVersion: string | null; reasons: string[] } {
  if (!loaded.ok) return { modelVersion: null, reasons: [loaded.reason] };
  const { eligibility, modelVersion } = loaded.model.bundle;
  const mapped = toModelEvent(fact, eligibility);
  const reasons = mapped.ok ? [] : [...mapped.reasons];
  if (eligibility.requires_account_reference && fact.accountRef === null) {
    reasons.push("The model needs an account reference to read the account's earlier transactions.");
  }
  if (reasons.length === 0) reasons.push(`Recorded without a model assessment (for example before ${modelVersion} was deployed).`);
  return { modelVersion, reasons };
}

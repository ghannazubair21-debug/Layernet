/**
 * How a stored risk assessment is shown in the browser. Pure and shared by
 * the server-records client, the browser-local store and the pages.
 *
 * New assessments come only from the trained account-history Transformer
 * (0–1 model score). Historical rules-baseline scores (0–100 heuristic) are
 * shown exactly as recorded, labelled as historical, and never mixed with
 * model scores in an average or a chart.
 */
import { z } from "zod";
import { ModelExplanationSchema, type RiskAssessment } from "./domain/contracts";
import type { RiskLevel, TransactionDecision } from "./types";

export const AssessmentViewSchema = z.object({
  assessorKind: z.enum(["rules", "model"]),
  /** e.g. "Account-history Transformer" or "Rules baseline 1.1 (historical)". */
  assessorLabel: z.string().min(1).max(160),
  modelVersion: z.string().min(1).max(80).nullable(),
  artifactSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  score: z.number().finite(),
  scoreScale: z.object({ min: z.number().finite(), max: z.number().finite() }),
  scoreSemantics: z.string().min(1).max(40),
  threshold: z.number().finite().nullable(),
  decision: z.enum(["Clear", "Review", "Block"]),
  factors: z.array(z.string()).max(50),
  limitations: z.array(z.string()).max(40),
  explanation: ModelExplanationSchema.nullable(),
  legacyImport: z.boolean(),
  assessedAt: z.string().nullable(),
  recordedAt: z.string().nullable(),
});
export type AssessmentView = z.infer<typeof AssessmentViewSchema>;

/** Why a recorded transaction has no model assessment. */
export interface ModelUnavailable {
  modelVersion: string | null;
  reasons: string[];
}

export const RISK_FOR_DECISION: Record<TransactionDecision, RiskLevel> = { Clear: "Low", Review: "Medium", Block: "High" };
export const STATUS_FOR_DECISION = { Clear: "Cleared", Review: "Reviewed", Block: "Flagged" } as const;

/** Screens show at most this many earlier transactions, strongest effect first. */
export const SHOWN_HISTORY = 5;

/** The `count` earlier transactions with the strongest effect on the score, strongest first. */
export function strongestHistory<T extends { occlusionEffect: number }>(history: readonly T[], count = SHOWN_HISTORY): T[] {
  return [...history].sort((a, b) => Math.abs(b.occlusionEffect) - Math.abs(a.occlusionEffect)).slice(0, count);
}

/**
 * An assessment as sent in a list: only the earlier transactions a screen can
 * show. With all 32, a list of 500 records can pass Vercel's 4.5 MB response
 * limit. `historyUsed` still gives the true count, and the stored assessment
 * and GET /api/transactions/[id] keep the full evidence.
 */
export function forList(assessment: RiskAssessment): RiskAssessment {
  const { explanation } = assessment;
  if (!explanation || explanation.history.length <= SHOWN_HISTORY) return assessment;
  return { ...assessment, explanation: { ...explanation, history: strongestHistory(explanation.history) } };
}

export const MODEL_LABEL = "Account-history Transformer";

export function toAssessmentView(assessment: RiskAssessment): AssessmentView {
  const model = assessment.assessor.kind === "model" ? assessment.assessor : null;
  const rules = assessment.assessor.kind === "rules" ? assessment.assessor : null;
  return {
    assessorKind: assessment.assessor.kind,
    assessorLabel: model ? MODEL_LABEL : `Rules baseline ${rules?.version ?? ""} (historical)`.replace("  ", " "),
    modelVersion: model ? model.modelVersion : null,
    artifactSha256: model ? model.artifactSha256 : null,
    score: assessment.score,
    scoreScale: assessment.scoreScale,
    scoreSemantics: assessment.scoreSemantics,
    threshold: assessment.threshold,
    decision: assessment.decision,
    factors: assessment.factors,
    limitations: assessment.limitations,
    explanation: assessment.explanation ?? null,
    legacyImport: assessment.legacyImport,
    assessedAt: assessment.assessedAt,
    recordedAt: assessment.recordedAt,
  };
}

/** A browser-local record saved before model scoring existed: its rules score, labelled as historical. */
export function legacyLocalAssessment(score: number, decision: TransactionDecision): AssessmentView {
  return {
    assessorKind: "rules",
    assessorLabel: "Rules baseline (historical browser record)",
    modelVersion: null,
    artifactSha256: null,
    score,
    scoreScale: { min: 0, max: 100 },
    scoreSemantics: "uncalibrated-heuristic",
    threshold: null,
    decision,
    factors: [],
    limitations: ["Saved in this browser by the former rules baseline; its scoring version and inputs were not recorded."],
    explanation: null,
    legacyImport: true,
    assessedAt: null,
    recordedAt: null,
  };
}

/** "0.873" for a model score ("< 0.001" when it rounds to zero), "64 / 100" for a historical heuristic. */
export function formatScore(view: Pick<AssessmentView, "assessorKind" | "score" | "scoreScale"> | null): string {
  if (!view) return "—";
  if (view.assessorKind === "model") return view.score < 0.0005 ? "< 0.001" : view.score.toFixed(3);
  return `${Math.round(view.score)} / ${view.scoreScale.max}`;
}

export function scoreMeaning(view: Pick<AssessmentView, "assessorKind">): string {
  return view.assessorKind === "model"
    ? "Risk score from 0 to 1: higher means more unusual for this account. It is not the chance of fraud; the model was tested only on synthetic data."
    : "Older rules score (0 to 100), kept as it was recorded. It is not the chance of fraud and did not come from the risk model.";
}

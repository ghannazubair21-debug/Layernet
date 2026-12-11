/**
 * Test-only builders for UI transactions. The model explanation here is a
 * small hand-written structure for rendering tests; it is not a model output
 * and is never used outside tests.
 */
import { legacyLocalAssessment, MODEL_LABEL, RISK_FOR_DECISION, STATUS_FOR_DECISION, type AssessmentView } from "@/lib/assessmentView";
import type { Transaction, TransactionDecision, TransactionRecord } from "@/lib/types";

export function modelView(score: number, decision: TransactionDecision): AssessmentView {
  return {
    assessorKind: "model",
    assessorLabel: MODEL_LABEL,
    modelVersion: "test-fixture-untrained-v1",
    artifactSha256: "a".repeat(64),
    score,
    scoreScale: { min: 0, max: 1 },
    scoreSemantics: "uncalibrated-model-score",
    threshold: 0.5,
    decision,
    factors: [],
    limitations: ["Test fixture."],
    explanation: {
      method: "exact-shapley-feature-groups+history-occlusion.v1",
      space: "log-odds",
      fullLogit: 0.4,
      referenceLogit: -0.1,
      referenceProbability: 0.475,
      contributions: [
        { player: "amount", label: "Amount", shapley: 0.3 },
        { player: "history", label: "Account history", shapley: 0.2 },
      ],
      efficiencyGap: 0,
      history: [{ sourceTransactionId: "TX-EARLIER", hoursBeforeCurrent: 2, amount: 20, channel: "web", occlusionEffect: 0.15 }],
      historyAvailable: 1,
      historyUsed: 1,
      historyExcluded: [],
      decisionRationale: "Test rationale.",
    },
    legacyImport: false,
    assessedAt: "2026-11-27T10:00:00.000Z",
    recordedAt: "2026-11-27T10:00:00.000Z",
  };
}

export function scoredTransaction(record: TransactionRecord, assessment: AssessmentView): Transaction {
  return { ...record, assessment, risk: RISK_FOR_DECISION[assessment.decision], status: STATUS_FOR_DECISION[assessment.decision] };
}

export function legacyTransaction(record: TransactionRecord, score: number, decision: TransactionDecision): Transaction {
  return scoredTransaction(record, legacyLocalAssessment(score, decision));
}

export function unscoredTransaction(record: TransactionRecord, reasons: string[]): Transaction {
  return { ...record, assessment: null, unavailable: { modelVersion: null, reasons }, risk: null, status: "Unscored" };
}

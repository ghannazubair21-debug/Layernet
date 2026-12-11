import type { Transaction } from "./types";

/**
 * Display labels for a transaction's stored decision. New decisions come from
 * the account-history Transformer's validation-selected thresholds; older
 * records may carry a historical rules decision. No person has reviewed
 * anything because of these labels. "Unscored" means the model could not
 * score the transaction (the reasons are shown with it).
 */
export const DECISION_LABELS: Record<Transaction["status"], string> = {
  Cleared: "Clear",
  Reviewed: "Needs review",
  Flagged: "Flagged",
  Unscored: "Not scored",
};

export const DECISION_HEADING = "Decision";

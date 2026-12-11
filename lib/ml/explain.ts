/**
 * Scoring and model-derived explanations for the account-history Transformer.
 *
 * Every number here comes from evaluating the trained model:
 *
 * 1. Exact Shapley values (log-odds space) over five players: the current
 *    transaction's amount, time of day, day of week and channel, and the
 *    account's history as one player. A current-token player that is "absent"
 *    takes the bundle's reference value (training medians; channel = not
 *    provided); absent history means the sequence has no earlier tokens. All
 *    2⁵ coalitions are evaluated, so the values add up exactly to
 *    logit(full) − logit(all absent) (checked and stored as efficiencyGap).
 * 2. History occlusion: for each earlier transaction used, the change in the
 *    logit when that one transaction is removed from the sequence.
 *
 * Attention weights are not used for explanations.
 */
import {
  FEATURE_GROUPS,
  MAX_HISTORY,
  encodeSequence,
  type FeatureGroup,
  type ModelChannel,
  type SequenceEvent,
} from "./accountSequence";
import type { ServingBundle } from "./modelBundle";
import { calibratedProbability, sigmoid, transformerLogit, type ForwardModel } from "./transformer";

export const EXPLANATION_METHOD = "exact-shapley-feature-groups+history-occlusion.v1" as const;

export type Player = FeatureGroup | "history";
export const PLAYERS: readonly Player[] = ["amount", "time_of_day", "day_of_week", "channel", "history"];

export const PLAYER_LABELS: Record<Player, string> = {
  amount: "Amount",
  time_of_day: "Time of day",
  day_of_week: "Day of week",
  channel: "Channel",
  history: "Account history",
};

export type Decision = "Clear" | "Review" | "Block";

export interface HistoryEvidence {
  /** Source transaction id of the earlier record (same workspace). */
  sourceTransactionId: string;
  hoursBeforeCurrent: number;
  amount: number;
  channel: ModelChannel;
  /** logit(full sequence) − logit(sequence without this transaction). */
  occlusionEffect: number;
}

export interface ModelExplanation {
  method: typeof EXPLANATION_METHOD;
  space: "log-odds";
  fullLogit: number;
  referenceLogit: number;
  referenceProbability: number;
  contributions: Array<{ player: Player; label: string; shapley: number }>;
  /** |Σ shapley − (fullLogit − referenceLogit)|; exact Shapley makes this ~0. */
  efficiencyGap: number;
  history: HistoryEvidence[];
  historyAvailable: number;
  historyUsed: number;
  /** Earlier records of the account that the model could not take as history, with why. */
  historyExcluded: Array<{ reason: string; count: number }>;
  decisionRationale: string;
}

export interface ModelScore {
  logit: number;
  probability: number;
  decision: Decision;
  thresholds: { review: number; block: number | null };
  explanation: ModelExplanation;
}

export interface LoadedModel {
  bundle: ServingBundle;
  forward: ForwardModel;
  /** Recomputed digest of the canonical weight bytes; equals bundle.weightsSha256. */
  artifactSha256: string;
}

export interface HistoryInput extends SequenceEvent {
  sourceTransactionId: string;
}

function decide(probability: number, thresholds: { review: number; block: number | null }): Decision {
  if (thresholds.block !== null && probability >= thresholds.block) return "Block";
  if (probability >= thresholds.review) return "Review";
  return "Clear";
}

function factorial(n: number): number {
  let value = 1;
  for (let i = 2; i <= n; i += 1) value *= i;
  return value;
}

const fmt = (value: number, digits = 3) => value.toFixed(digits);

/**
 * Scores one transaction with up to MAX_HISTORY earlier transactions of its
 * account (oldest first, strictly earlier) and explains the result.
 */
export function scoreAndExplain(
  model: LoadedModel,
  current: SequenceEvent,
  history: readonly HistoryInput[],
  context: { historyAvailable: number; historyExcluded: Array<{ reason: string; count: number }> },
): ModelScore {
  const used = history.slice(-MAX_HISTORY);
  const encoded = encodeSequence(current, used);
  const last = encoded.features.length - 1;
  const reference = model.bundle.referenceToken;

  const valueOf = (present: ReadonlySet<Player>): number => {
    const features = encoded.features.map((row) => [...row]);
    const mask = [...encoded.mask];
    for (const group of Object.keys(FEATURE_GROUPS) as FeatureGroup[]) {
      if (present.has(group)) continue;
      for (const index of FEATURE_GROUPS[group]) features[last][index] = reference[index];
    }
    if (!present.has("history")) {
      for (let row = 0; row < last; row += 1) {
        features[row] = features[row].map(() => 0);
        mask[row] = false;
      }
    }
    return transformerLogit(model.forward, features, mask);
  };

  // Exact Shapley over all 2^n coalitions.
  const n = PLAYERS.length;
  const values = new Map<number, number>();
  for (let bits = 0; bits < 1 << n; bits += 1) {
    values.set(bits, valueOf(new Set(PLAYERS.filter((_, index) => bits & (1 << index)))));
  }
  const fullLogit = values.get((1 << n) - 1)!;
  const referenceLogit = values.get(0)!;
  const contributions = PLAYERS.map((player, index) => {
    let shapley = 0;
    for (let bits = 0; bits < 1 << n; bits += 1) {
      if (bits & (1 << index)) continue;
      const size = bits.toString(2).split("").filter((bit) => bit === "1").length;
      const weight = (factorial(size) * factorial(n - size - 1)) / factorial(n);
      shapley += weight * (values.get(bits | (1 << index))! - values.get(bits)!);
    }
    return { player, label: PLAYER_LABELS[player], shapley };
  });
  const efficiencyGap = Math.abs(contributions.reduce((sum, item) => sum + item.shapley, 0) - (fullLogit - referenceLogit));

  // Leave-one-out occlusion of each earlier transaction.
  const currentMs = Date.parse(current.time);
  const historyEvidence: HistoryEvidence[] = used.map((event, index) => {
    const without = used.filter((_, other) => other !== index);
    const reduced = encodeSequence(current, without);
    return {
      sourceTransactionId: event.sourceTransactionId,
      hoursBeforeCurrent: (currentMs - Date.parse(event.time)) / 3_600_000,
      amount: event.amount,
      channel: event.channel,
      occlusionEffect: fullLogit - transformerLogit(model.forward, reduced.features, reduced.mask),
    };
  });

  const probability = calibratedProbability(fullLogit, model.bundle.calibration);
  const thresholds = model.bundle.thresholds;
  const decision = decide(probability, thresholds);
  const belowBlock = thresholds.block === null
    ? "; this model has no Block threshold (on validation data no threshold reached the precision target)"
    : ` and below the Block threshold ${fmt(thresholds.block)}`;
  const decisionRationale =
    decision === "Block"
      ? `Model score ${fmt(probability)} is at or above the Block threshold ${fmt(thresholds.block ?? Number.NaN)}.`
      : decision === "Review"
        ? `Model score ${fmt(probability)} is at or above the Review threshold ${fmt(thresholds.review)}${belowBlock}.`
        : `Model score ${fmt(probability)} is below the Review threshold ${fmt(thresholds.review)}.`;

  return {
    logit: fullLogit,
    probability,
    decision,
    thresholds,
    explanation: {
      method: EXPLANATION_METHOD,
      space: "log-odds",
      fullLogit,
      referenceLogit,
      referenceProbability: calibratedProbability(referenceLogit, model.bundle.calibration),
      contributions,
      efficiencyGap,
      history: historyEvidence,
      historyAvailable: context.historyAvailable,
      historyUsed: used.length,
      historyExcluded: context.historyExcluded,
      decisionRationale: `${decisionRationale} Thresholds were selected on the validation period only.`,
    },
  };
}

/** Human-readable factor lines derived only from the explanation's numbers. */
export function explanationFactors(score: ModelScore): string[] {
  const { explanation } = score;
  const ordered = [...explanation.contributions].sort((a, b) => Math.abs(b.shapley) - Math.abs(a.shapley));
  const lines = ordered.map(
    (item) => `${item.label}: ${item.shapley >= 0 ? "+" : "−"}${fmt(Math.abs(item.shapley))} log-odds (exact Shapley value; ${item.shapley >= 0 ? "raised" : "lowered"} the score).`,
  );
  const top = [...explanation.history].sort((a, b) => Math.abs(b.occlusionEffect) - Math.abs(a.occlusionEffect)).slice(0, 3);
  for (const event of top) {
    lines.push(
      `Earlier transaction ${event.sourceTransactionId} (${fmt(event.hoursBeforeCurrent, 1)} h before, amount ${event.amount}, channel ${event.channel}): removing it changes the score by ${event.occlusionEffect >= 0 ? "−" : "+"}${fmt(Math.abs(event.occlusionEffect))} log-odds.`,
    );
  }
  lines.push(explanation.decisionRationale);
  return lines;
}

export { sigmoid };

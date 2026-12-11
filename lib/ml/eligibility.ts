/**
 * Which LayerNet transactions the deployed model may score, and how an
 * eligible record becomes a model event. The contract comes from the serving
 * bundle (`eligibility`), i.e. from what the training data actually contained;
 * nothing outside it is mapped or guessed.
 */
import type { ModelChannel, SequenceEvent } from "./accountSequence";
import type { ServingBundle } from "./modelBundle";

export interface ScorableRecord {
  eventTime: string;
  amount: number;
  currency: string | null;
  type: string;
  channel: string | null;
}

export type EventMapping = { ok: true; event: SequenceEvent } | { ok: false; reasons: string[] };

export const NOT_PROVIDED_CHANNEL = "(not provided)";

/** Maps a record onto the model's input, or lists every reason it is outside the contract. */
export function toModelEvent(record: ScorableRecord, eligibility: ServingBundle["eligibility"]): EventMapping {
  const reasons: string[] = [];
  if (record.currency !== eligibility.currency) {
    reasons.push(record.currency === null
      ? `The currency is unknown; the model only scores ${eligibility.currency} amounts and never assumes a currency.`
      : `The model only scores ${eligibility.currency} amounts; ${record.currency} is not converted.`);
  }
  if (!eligibility.types.includes(record.type)) {
    reasons.push(`The model only scores ${eligibility.types.join(" / ")} transactions; its training data contains no ${record.type} transactions.`);
  }
  const key = record.channel ?? NOT_PROVIDED_CHANNEL;
  const channel: ModelChannel | undefined = eligibility.channels[key];
  if (channel === undefined) {
    const known = Object.keys(eligibility.channels).filter((name) => name !== NOT_PROVIDED_CHANNEL);
    reasons.push(`The model's training data has no ${key} channel; it scores ${known.join(" / ")} or a missing channel.`);
  }
  if (!Number.isFinite(record.amount) || record.amount < 0) reasons.push("The amount is not a finite, non-negative number.");
  if (!Number.isFinite(Date.parse(record.eventTime))) reasons.push("The event time is not a valid date.");
  if (reasons.length > 0 || channel === undefined) return { ok: false, reasons };
  return { ok: true, event: { time: new Date(record.eventTime).toISOString(), amount: record.amount, channel } };
}

/** Counts excluded history records by reason, in first-seen order. */
export function countReasons(reasons: readonly string[]): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts].map(([reason, count]) => ({ reason, count }));
}

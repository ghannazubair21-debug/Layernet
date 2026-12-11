/**
 * LayerNet account-sequence input contract `layernet.account-sequence.v1`.
 *
 * The same arithmetic as ml/src/layernet_ml/account_sequence.py (the training
 * definition). The parity fixtures exported with each model pin the two
 * implementations to the same numbers (lib/ml/__tests__/parity.test.ts).
 *
 * A sequence is the current transaction plus up to MAX_HISTORY earlier
 * transactions of the same account (strictly earlier, oldest first). Each
 * token uses only that transaction's amount, clock time and channel, and its
 * time distance to the current transaction.
 */

export const FEATURE_SCHEMA_VERSION = "layernet.account-sequence.v1" as const;
export const MAX_HISTORY = 32;
export const SEQUENCE_LENGTH = MAX_HISTORY + 1;

export const FEATURE_NAMES = [
  "amount_log1p_div10",
  "hour_sin",
  "hour_cos",
  "weekday_sin",
  "weekday_cos",
  "channel_pos",
  "channel_web",
  "channel_unknown",
  "age_hours_log1p_div10",
  "is_current",
] as const;
export const FEATURE_COUNT = FEATURE_NAMES.length;

export const MODEL_CHANNELS = ["pos", "web", "unknown"] as const;
export type ModelChannel = (typeof MODEL_CHANNELS)[number];

/** Current-token feature groups that explanations attribute to (indices into FEATURE_NAMES). */
export const FEATURE_GROUPS = {
  amount: [0],
  time_of_day: [1, 2],
  day_of_week: [3, 4],
  channel: [5, 6, 7],
} as const satisfies Record<string, readonly number[]>;
export type FeatureGroup = keyof typeof FEATURE_GROUPS;

export interface SequenceEvent {
  /** ISO 8601 UTC time; the clock fields are read in UTC. */
  time: string;
  amount: number;
  channel: ModelChannel;
}

export interface EncodedSequence {
  /** SEQUENCE_LENGTH rows of FEATURE_COUNT values; padded rows are zero. */
  features: number[][];
  /** true for real tokens; the current transaction is always the last row. */
  mask: boolean[];
  /** The history events actually used (newest MAX_HISTORY, oldest first). */
  history: SequenceEvent[];
}

const HOUR_MS = 3_600_000;

function parseTime(value: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new RangeError("Event time must be a valid date.");
  return ms;
}

export function tokenFeatures(event: SequenceEvent, currentMs: number, isCurrent: boolean): number[] {
  if (!Number.isFinite(event.amount) || event.amount < 0) throw new RangeError("Amount must be finite and non-negative.");
  if (!MODEL_CHANNELS.includes(event.channel)) throw new RangeError(`Unsupported channel ${String(event.channel)}.`);
  const ms = parseTime(event.time);
  const ageMs = currentMs - ms;
  if (ageMs < 0 || (!isCurrent && ageMs === 0)) throw new RangeError("History events must be strictly earlier than the current event.");
  const date = new Date(ms);
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  const weekday = (date.getUTCDay() + 6) % 7; // Monday = 0, as in Python's datetime.weekday()
  return [
    Math.log1p(event.amount) / 10,
    Math.sin((2 * Math.PI * hour) / 24),
    Math.cos((2 * Math.PI * hour) / 24),
    Math.sin((2 * Math.PI * weekday) / 7),
    Math.cos((2 * Math.PI * weekday) / 7),
    event.channel === "pos" ? 1 : 0,
    event.channel === "web" ? 1 : 0,
    event.channel === "unknown" ? 1 : 0,
    Math.log1p(ageMs / HOUR_MS) / 10,
    isCurrent ? 1 : 0,
  ];
}

/** Left-padded encoding; `history` must be oldest first and strictly earlier than `current`. */
export function encodeSequence(current: SequenceEvent, history: readonly SequenceEvent[]): EncodedSequence {
  const currentMs = parseTime(current.time);
  for (let index = 1; index < history.length; index += 1) {
    if (parseTime(history[index].time) < parseTime(history[index - 1].time)) throw new RangeError("History must be ordered oldest first.");
  }
  const kept = history.slice(-MAX_HISTORY);
  const features: number[][] = Array.from({ length: SEQUENCE_LENGTH }, () => new Array<number>(FEATURE_COUNT).fill(0));
  const mask = new Array<boolean>(SEQUENCE_LENGTH).fill(false);
  const offset = MAX_HISTORY - kept.length;
  kept.forEach((event, index) => {
    features[offset + index] = tokenFeatures(event, currentMs, false);
    mask[offset + index] = true;
  });
  features[SEQUENCE_LENGTH - 1] = tokenFeatures(current, currentMs, true);
  mask[SEQUENCE_LENGTH - 1] = true;
  return { features, mask, history: kept };
}

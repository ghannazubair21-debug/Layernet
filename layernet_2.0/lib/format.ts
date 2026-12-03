const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hour12: false,
});

/** Timestamps are shown in UTC, matching the rules baseline's UTC hour rule. */
export function formatUtc(iso: string): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? `${dateTime.format(new Date(time))} UTC` : "Unknown time";
}

export const DECISION_LABEL = { Clear: "Clear", Review: "Needs review", Block: "Block" } as const;

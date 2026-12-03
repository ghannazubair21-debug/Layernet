/**
 * Deterministic SYNTHETIC transaction fixtures for tests and performance
 * measurements. Generated from a fixed seed: the same arguments always give
 * the same rows. They are test inputs only, never presented as real data or
 * research results.
 */
export type FixtureRow = {
  sourceTransactionId: string;
  eventTime: string;
  amount: number;
  currency: string;
  type: "Purchase" | "Refund" | "Withdrawal";
  channel: "Web" | "Mobile" | "POS";
  location: string;
  accountRef: string;
  deviceRef: string;
};

/** mulberry32: small, fast, deterministic PRNG. */
export function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES = ["Purchase", "Purchase", "Purchase", "Refund", "Withdrawal"] as const;
const CHANNELS = ["Web", "Mobile", "POS"] as const;
const LOCATIONS = ["Lahore, PK", "Karachi, PK", "Islamabad, PK", "Dubai, AE", "London, GB"];

/**
 * `accounts` accounts × `perAccount` transactions, in a shuffled (non-chronological)
 * order, all within 2026-01-01 … 2026-06-30 UTC.
 */
export function syntheticTransactions(accounts: number, perAccount: number, seed = 20261203, idPrefix = "SYN"): FixtureRow[] {
  const random = prng(seed);
  const start = Date.parse("2026-01-01T00:00:00Z");
  const span = Date.parse("2026-06-30T00:00:00Z") - start;
  const rows: FixtureRow[] = [];
  for (let a = 0; a < accounts; a += 1) {
    const home = LOCATIONS[a % LOCATIONS.length];
    for (let t = 0; t < perAccount; t += 1) {
      const amount = Math.round((10 + random() ** 3 * 500_000) * 100) / 100;
      rows.push({
        sourceTransactionId: `${idPrefix}-A${String(a + 1).padStart(3, "0")}-T${String(t + 1).padStart(4, "0")}`,
        eventTime: new Date(start + Math.floor(random() * span / 1000) * 1000).toISOString(),
        amount,
        currency: "PKR",
        type: TYPES[Math.floor(random() * TYPES.length)],
        channel: CHANNELS[Math.floor(random() * CHANNELS.length)],
        location: random() < 0.9 ? home : LOCATIONS[Math.floor(random() * LOCATIONS.length)],
        accountRef: `ACCT-${String(a + 1).padStart(4, "0")}`,
        deviceRef: `DEV-${String(a + 1).padStart(4, "0")}-${random() < 0.95 ? "1" : "2"}`,
      });
    }
  }
  // Fisher–Yates shuffle with the same generator: rows arrive out of chronological order.
  for (let i = rows.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

const HEADER = ["sourceTransactionId", "eventTime", "amount", "currency", "type", "channel", "location", "accountRef", "deviceRef"] as const;

export function toCsv(rows: FixtureRow[]): string {
  const cell = (value: string | number) => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [HEADER.join(","), ...rows.map((row) => HEADER.map((name) => cell(row[name])).join(","))].join("\r\n") + "\r\n";
}

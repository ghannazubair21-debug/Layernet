import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CURRENCY, formatAmount, isCurrencyCode, UNKNOWN_CURRENCY_LABEL } from "@/lib/currency";
import { getStoredTransactions, STORAGE_KEY } from "@/lib/transactionStorage";

const base = {
  transactionId: "TX-CUR-1",
  amount: 10_000,
  type: "Withdrawal",
  location: "Lahore, PK",
  channel: "Mobile",
  timestamp: "2026-11-27T12:00:00.000Z",
} as const;

describe("formatAmount", () => {
  it("shows the original currency code and never a $ symbol for unknown currency", () => {
    expect(formatAmount(10_000, "PKR")).toBe("PKR 10,000.00");
    expect(formatAmount(12.5, "USD")).toBe("USD 12.50");
    expect(formatAmount(10_000, undefined)).toBe(`10,000.00 ${UNKNOWN_CURRENCY_LABEL}`);
    expect(formatAmount(10_000, null)).not.toContain("$");
    expect(formatAmount(1, "usd")).toBe(`1.00 ${UNKNOWN_CURRENCY_LABEL}`);
  });

  it("validates ISO 4217 alphabetic codes and defaults to USD, the currency the risk model scores", () => {
    expect(DEFAULT_CURRENCY).toBe("USD");
    expect(isCurrencyCode("PKR")).toBe(true);
    expect(isCurrencyCode("pkr")).toBe(false);
    expect(isCurrencyCode("RUPEES")).toBe(false);
    expect(isCurrencyCode(undefined)).toBe(false);
  });
});

describe("local storage decoding", () => {
  beforeEach(() => window.localStorage.clear());

  it("round-trips a recorded currency, keeps legacy records as unknown and drops malformed codes", () => {
    const stored = [
      { ...base, transactionId: "TX-NEW", currency: "PKR", riskScore: 60, risk: "Medium", status: "Reviewed" },
      { ...base, transactionId: "TX-OLD", riskScore: 60, risk: "Medium", status: "Reviewed" },
      { ...base, transactionId: "TX-BAD", currency: "rupees", riskScore: 60, risk: "Medium", status: "Reviewed" },
    ];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

    const decoded = getStoredTransactions();
    expect(decoded.map((item) => item.transactionId)).toEqual(["TX-NEW", "TX-OLD", "TX-BAD"]);
    expect(decoded[0].currency).toBe("PKR");
    expect(decoded[1]).not.toHaveProperty("currency");
    expect(decoded[2]).not.toHaveProperty("currency");
  });

  it("keeps an old browser record's rules score as a labelled historical assessment, never as a model score", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...base, transactionId: "TX-OLD", riskScore: 60, risk: "Medium", status: "Reviewed" }]));
    const [decoded] = getStoredTransactions();
    expect(decoded.assessment).toMatchObject({ assessorKind: "rules", score: 60, scoreScale: { min: 0, max: 100 }, decision: "Review", modelVersion: null });
    expect(decoded.status).toBe("Reviewed");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DuplicateTransactionError,
  RecordsApiError,
  SESSION_REFRESH_WAIT_MS,
  fetchServerTransactions,
  recordTransaction,
  toUiTransaction,
  type ServerTransactionItem,
} from "../serverRecords";

const item = (overrides: { decision?: "Clear" | "Review" | "Block"; currency?: string | null; legacy?: boolean } = {}): ServerTransactionItem => ({
  fact: {
    id: "8d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", workspaceId: "1d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f",
    sourceTransactionId: "TX-1", eventTime: "2026-11-28T10:00:00.000Z", amount: 50.5,
    currency: overrides.currency === undefined ? "PKR" : overrides.currency, type: "Purchase",
    accountRef: `hmac1:${"a".repeat(64)}`, channel: "Web", location: null, deviceRef: null,
    provenance: { kind: "manual-entry", enteredBy: "2d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f" }, ingestedAt: "2026-11-28T10:00:01.000Z",
  } as ServerTransactionItem["fact"],
  latestPrimaryAssessment: { score: 72, decision: overrides.decision ?? "Review", legacyImport: overrides.legacy ?? false } as ServerTransactionItem["latestPrimaryAssessment"],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("toUiTransaction", () => {
  it("maps a stored record to the history view, keeping pseudonyms and the stored decision", () => {
    expect(toUiTransaction(item())).toEqual({
      recordId: "8d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", transactionId: "TX-1", timestamp: "2026-11-28T10:00:00.000Z", amount: 50.5, type: "Purchase", currency: "PKR",
      accountId: `hmac1:${"a".repeat(64)}`, channel: "Web", riskScore: 72, risk: "Medium", status: "Reviewed",
    });
  });

  it("shows a legacy import with unknown currency as unknown, with its saved decision", () => {
    const ui = toUiTransaction(item({ currency: null, decision: "Block", legacy: true }));
    expect(ui).toMatchObject({ risk: "High", status: "Flagged" });
    expect(ui).not.toHaveProperty("currency");
  });

  it("skips a record without an assessment", () => {
    expect(toUiTransaction({ ...item(), latestPrimaryAssessment: null })).toBeNull();
  });
});

describe("records API client", () => {
  it("shares one list request between concurrent callers", async () => {
    const fetchMock = vi.fn(async () => Response.json({ items: [item()] }));
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([fetchServerTransactions(), fetchServerTransactions()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    await fetchServerTransactions();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends only the server's input fields, never a score", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ analysis: null, notices: ["n"] }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await recordTransaction({ transactionId: "TX-9", timestamp: "2026-11-28T10:00:00.000Z", amount: 5, currency: "USD", type: "Purchase", accountId: "ACC" });
    expect(result).toEqual({ analysis: null, notices: ["n"] });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      sourceTransactionId: "TX-9", eventTime: "2026-11-28T10:00:00.000Z", amount: 5, currency: "USD", type: "Purchase", accountRef: "ACC",
    });
  });

  it("turns 409 into a duplicate error and other failures into safe messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "exists" }, { status: 409 })));
    await expect(recordTransaction({ transactionId: "T", timestamp: "2026-11-28T10:00:00.000Z", amount: 1, currency: "USD", type: "x" })).rejects.toBeInstanceOf(DuplicateTransactionError);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>proxy error</html>", { status: 503 })));
    const error = await fetchServerTransactions().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecordsApiError);
    expect((error as Error).message).toBe("Saved records are unavailable right now. Try again shortly.");
  });
});

describe("session refresh", () => {
  it("retries a 401 once after a pause, then reports a real sign-out", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(Response.json({ error: "Sign in required." }, { status: 401 }))
        .mockResolvedValueOnce(Response.json({ items: [item()] }));
      vi.stubGlobal("fetch", fetchMock);
      const pending = fetchServerTransactions();
      await vi.advanceTimersByTimeAsync(SESSION_REFRESH_WAIT_MS);
      expect(await pending).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Sign in required." }, { status: 401 })));
      const failing = fetchServerTransactions().catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(SESSION_REFRESH_WAIT_MS);
      expect(await failing).toMatchObject({ status: 401 });
    } finally {
      vi.useRealTimers();
    }
  });
});

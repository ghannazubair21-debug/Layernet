import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DuplicateTransactionError,
  RecordsApiError,
  SESSION_REFRESH_WAIT_MS,
  fetchServerTransactions,
  importLegacyBatch,
  recordTransaction,
  toUiTransaction,
  type ServerTransactionItem,
} from "../serverRecords";
import { WORKSPACE_HEADER } from "@/lib/domain/contracts";
import { fetchCases } from "../cases";
import { getSelectedWorkspaceId, readWorkspaceNotice, setSelectedWorkspaceId } from "../workspaceSelection";

const item = (overrides: { decision?: "Clear" | "Review" | "Block"; currency?: string | null; legacy?: boolean } = {}): ServerTransactionItem => ({
  fact: {
    id: "8d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", workspaceId: "1d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f",
    sourceTransactionId: "TX-1", eventTime: "2026-11-28T10:00:00.000Z", amount: 50.5,
    currency: overrides.currency === undefined ? "PKR" : overrides.currency, type: "Purchase",
    accountRef: `hmac1:${"a".repeat(64)}`, channel: "Web", location: null, deviceRef: null,
    provenance: { kind: "manual-entry", enteredBy: "2d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f" }, ingestedAt: "2026-11-28T10:00:01.000Z",
  } as ServerTransactionItem["fact"],
  latestPrimaryAssessment: {
    id: "9d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", workspaceId: "1d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", transactionId: "8d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f",
    assessor: overrides.legacy
      ? { kind: "rules", name: "LayerNet rules baseline", version: "v1.1" }
      : { kind: "model", family: "temporal-transformer", modelVersion: "m-v1", artifactSha256: "b".repeat(64) },
    mode: "primary", featureSchemaVersion: "f", inputSha256: null,
    score: overrides.legacy ? 72 : 0.72, scoreScale: overrides.legacy ? { min: 0, max: 100 } : { min: 0, max: 1 },
    scoreSemantics: overrides.legacy ? "uncalibrated-heuristic" : "uncalibrated-model-score", calibrationRef: null, threshold: null,
    decision: overrides.decision ?? "Review", factors: [], limitations: [], explanation: null,
    assessedAt: null, recordedAt: "2026-11-28T10:00:02.000Z", legacyImport: overrides.legacy ?? false,
  } as ServerTransactionItem["latestPrimaryAssessment"],
});

const SCORED_RESPONSE = { fact: item().fact, assessment: null, model: { status: "unavailable", modelVersion: null, reasons: ["No trained model is deployed on this server."] }, notices: ["n"] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("toUiTransaction", () => {
  it("maps a stored record to the history view, keeping pseudonyms and the stored decision", () => {
    expect(toUiTransaction(item())).toMatchObject({
      recordId: "8d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f", transactionId: "TX-1", timestamp: "2026-11-28T10:00:00.000Z", amount: 50.5, type: "Purchase", currency: "PKR",
      accountId: `hmac1:${"a".repeat(64)}`, channel: "Web", risk: "Medium", status: "Reviewed",
      assessment: { assessorKind: "model", modelVersion: "m-v1", score: 0.72, decision: "Review" },
    });
  });

  it("shows a legacy import with unknown currency as unknown, with its saved decision", () => {
    const ui = toUiTransaction(item({ currency: null, decision: "Block", legacy: true }));
    expect(ui).toMatchObject({ risk: "High", status: "Flagged", assessment: { assessorKind: "rules", score: 72, legacyImport: true } });
    expect(ui).not.toHaveProperty("currency");
  });

  it("shows a record without an assessment as not scored, with the model's reasons and no score", () => {
    const ui = toUiTransaction({ ...item(), latestPrimaryAssessment: null, modelStatus: { status: "unavailable", modelVersion: "m-v1", reasons: ["Currency must be USD."] } });
    expect(ui).toMatchObject({ assessment: null, risk: null, status: "Unscored", unavailable: { modelVersion: "m-v1", reasons: ["Currency must be USD."] } });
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
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json(SCORED_RESPONSE, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await recordTransaction({ transactionId: "TX-9", timestamp: "2026-11-28T10:00:00.000Z", amount: 5, currency: "USD", type: "Purchase", accountId: "ACC" });
    expect(result).toEqual({
      analysis: { transactionId: "TX-1", assessment: null, unavailable: { modelVersion: null, reasons: ["No trained model is deployed on this server."] } },
      notices: ["n"],
    });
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

describe("workspace scope", () => {
  const SELECTED = "3d7e6f5a-1b2c-4d3e-8f90-0a1b2c3d4e5f";
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("sends no workspace header while the default workspace is in use", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchServerTransactions();
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has(WORKSPACE_HEADER)).toBe(false);
  });

  it("sends the selected workspace on reads, writes, imports and case calls", async () => {
    setSelectedWorkspaceId(SELECTED);
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      url.startsWith("/api/imports")
        ? Response.json({ importBatchId: "b", received: 0, imported: 0, duplicates: [], rejected: [], referencesDropped: 0 })
        : url.startsWith("/api/cases")
          ? Response.json({ items: [] })
          : Response.json({ items: [], ...SCORED_RESPONSE }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchServerTransactions();
    await recordTransaction({ transactionId: "TX-1", timestamp: "2026-11-28T10:00:00.000Z", amount: 1, currency: "USD", type: "Purchase" });
    await importLegacyBatch([]);
    await fetchCases();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [, init] of fetchMock.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get(WORKSPACE_HEADER)).toBe(SELECTED);
    }
    // A write keeps its own headers next to the workspace header.
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get("content-type")).toBe("application/json");
  });

  it("drops a workspace the server no longer recognises and says how to recover", async () => {
    setSelectedWorkspaceId(SELECTED);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Workspace not found." }, { status: 404 })));
    const error = await fetchServerTransactions().catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 404 });
    expect((error as Error).message).toMatch(/no longer available.*default workspace/);
    expect(getSelectedWorkspaceId()).toBeNull();
    expect(readWorkspaceNotice()).toMatch(/default workspace/);
  });

  it("keeps the selection when a record, not the workspace, is missing", async () => {
    setSelectedWorkspaceId(SELECTED);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Case not found." }, { status: 404 })));
    await expect(fetchCases()).rejects.toMatchObject({ status: 404, message: "Case not found." });
    expect(getSelectedWorkspaceId()).toBe(SELECTED);
  });
});

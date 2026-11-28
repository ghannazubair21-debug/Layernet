import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LegacyImportPanel from "@/components/LegacyImportPanel";
import { STORAGE_KEY } from "@/lib/transactionStorage";

const local = (id: string, extra: Record<string, unknown> = {}) => ({
  transactionId: id, amount: 10, type: "Purchase", timestamp: "2026-11-01T10:00:00.000Z",
  riskScore: 20, risk: "Low", status: "Cleared", ...extra,
});

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LegacyImportPanel", () => {
  it("says there is nothing to import when the browser has no history", async () => {
    render(<LegacyImportPanel savedTransactionIds={new Set()} />);
    expect(await screen.findByText(/nothing to import/)).toBeInTheDocument();
  });

  it("previews, imports only after confirmation, and leaves the browser copy untouched", async () => {
    const stored = JSON.stringify([local("A", { accountId: "ACC" }), local("B", { currency: "USD" }), { broken: true }]);
    window.localStorage.setItem(STORAGE_KEY, stored);
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const { records } = JSON.parse(String(init?.body)) as { records: unknown[] };
      return Response.json({ importBatchId: "batch-1", received: records.length, imported: 1, duplicates: ["B"], rejected: [], referencesDropped: 0 }, { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<LegacyImportPanel savedTransactionIds={new Set(["B"])} />);

    expect(await screen.findByText(/1 damaged record/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Review import/ }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/1 appear to be saved in your workspace already/)).toBeInTheDocument();
    expect(screen.getByText(/1 have no recorded currency/)).toBeInTheDocument();
    expect(screen.getByText(/1 include an account or device ID/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Import 2 record(s)" }));
    expect(await screen.findByText("Imported 1, skipped 1 already saved, rejected 0.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/imports/legacy");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(stored);
  });

  it("reports a failed batch without claiming success", async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([local("A")]));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Your role in this workspace does not allow this action." }, { status: 403 })));
    const user = userEvent.setup();
    render(<LegacyImportPanel savedTransactionIds={new Set()} />);
    await user.click(await screen.findByRole("button", { name: /Review import/ }));
    await user.click(screen.getByRole("button", { name: "Import 1 record(s)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("does not allow this action. 1 record(s) were not sent");
    expect(screen.getByText("Imported 0, skipped 0 already saved, rejected 0.")).toBeInTheDocument();
  });

  it("clears only the browser copy, after confirmation", async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([local("A")]));
    const user = userEvent.setup();
    render(<LegacyImportPanel savedTransactionIds={new Set()} />);
    await user.click(await screen.findByRole("button", { name: /Clear this browser's copy/ }));
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /Yes, clear this browser's copy/ }));
    await waitFor(() => expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull());
    expect(screen.getByText(/Records saved in your workspace are not affected/)).toBeInTheDocument();
  });
});

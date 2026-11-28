import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/analysis/page";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import { STORAGE_KEY } from "@/lib/transactionStorage";

async function fillAndSubmit() {
  const user = userEvent.setup();
  render(<RecordsModeProvider mode="server"><Page /></RecordsModeProvider>);
  await user.type(screen.getByLabelText("Transaction ID"), "TX-SERVER-1");
  await user.type(screen.getByLabelText("Amount"), "250");
  await user.type(screen.getByLabelText("Location"), "Lahore");
  fireEvent.change(screen.getByLabelText("Timestamp", { exact: false }), { target: { value: "2026-01-15T12:00" } });
  await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));
}

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("analysis form in a signed-in workspace", () => {
  it("saves through the records API, shows the server's result and notices, and writes nothing to the browser", async () => {
    const analysis = {
      ...analyzeTransaction({ transactionId: "TX-SERVER-1", amount: 250, currency: "PKR", type: "Purchase", location: "Lahore", channel: "Web", timestamp: "2026-01-15T12:00:00.000Z" }),
      features: { transactionsLastHour: null, transactionsLast24Hours: null, amountLast24Hours: null, locationChanged: null, channelChanged: null, deviceChanged: null, userBehavior: { amountZScore: null } },
      behavioralBaseline: { accountId: null, historicalTransactionCount: 0 },
    };
    const fetchMock = vi.fn(async () => Response.json({ analysis, notices: ["Server notice."] }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await fillAndSubmit();

    expect(await screen.findByText("Transaction scored on the server and saved to your workspace.")).toBeInTheDocument();
    expect(screen.getByText("Server notice.")).toBeInTheDocument();
    expect(screen.getByText(`Priority score: ${analysis.riskScore}/100`)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/transactions", expect.objectContaining({ method: "POST" }));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("shows a repeated transaction ID as a field error and saves nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "exists" }, { status: 409 })));
    await fillAndSubmit();
    expect(await screen.findByText(/already saved in this workspace/)).toBeInTheDocument();
    expect(screen.getByLabelText("Transaction ID")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/saved to your workspace\./)).not.toBeInTheDocument();
  });

  it("shows the server's reason when the request is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Too many requests. Retry later." }, { status: 429 })));
    await fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Retry later.");
  });
});

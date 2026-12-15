import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/analysis/page";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";
import { STORAGE_KEY } from "@/lib/transactionStorage";
import { loadTestModel } from "@/lib/server/ml/__tests__/testModel";
import { buildModelAssessment } from "@/lib/server/ml/modelAssessment";
import type { TransactionFact } from "@/lib/domain/contracts";

async function fillAndSubmit() {
  const user = userEvent.setup();
  render(<RecordsModeProvider mode="server"><Page /></RecordsModeProvider>);
  await user.type(screen.getByLabelText("Transaction ID"), "TX-SERVER-1");
  await user.type(screen.getByLabelText("Account ID"), "C-SERVER-1");
  await user.type(screen.getByLabelText("Amount"), "250");
  await user.type(screen.getByLabelText("Location"), "Lahore");
  fireEvent.change(screen.getByLabelText("Date and time", { exact: false }), { target: { value: "2026-01-15T12:00" } });
  await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));
}

const FACT_ID = "11111111-1111-4111-8111-111111111111";
const fact: TransactionFact = {
  id: FACT_ID,
  workspaceId: "22222222-2222-4222-8222-222222222222",
  sourceTransactionId: "TX-SERVER-1",
  eventTime: "2026-01-15T12:00:00.000Z",
  amount: 250,
  currency: "USD",
  type: "Purchase",
  accountRef: "hmac1:acct",
  channel: "Web",
  location: "Lahore",
  deviceRef: null,
  provenance: { kind: "manual-entry", enteredBy: "33333333-3333-4333-8333-333333333333" },
  ingestedAt: "2026-01-15T12:00:01.000Z",
};


beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("analysis form in a signed-in workspace", () => {
  it("shows the server's stored model score, version and explanation, and writes nothing to the browser", async () => {
    const loaded = loadTestModel();
    if (!loaded.ok) throw new Error(loaded.reason);
    const outcome = buildModelAssessment(loaded.model, fact, { time: fact.eventTime, amount: 250, channel: "web" }, [], { historyAvailable: 0, historyExcluded: [] }, new Date("2026-01-15T12:00:02.000Z"));
    const assessment = { ...outcome.assessment, recordedAt: "2026-01-15T12:00:02.000Z" };
    const modelVersion = loaded.model.bundle.modelVersion;
    const fetchMock = vi.fn(async () =>
      Response.json({ fact, assessment, model: { status: "scored", modelVersion }, notices: ["Server notice."] }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await fillAndSubmit();

    expect(await screen.findByText("Checked by the risk model and saved to your workspace.")).toBeInTheDocument();
    expect(screen.getByText("Server notice.")).toBeInTheDocument();
    expect(screen.getAllByText(assessment.score.toFixed(3)).length).toBeGreaterThan(0);
    expect(screen.getByText(modelVersion)).toBeInTheDocument();
    expect(screen.getByText(/Exact Shapley values/)).toBeInTheDocument();
    expect(screen.getByText("Why this score")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/transactions", expect.objectContaining({ method: "POST" }));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("shows why the model could not score, with no score", async () => {
    const reasons = ["Currency must be USD (got PKR)."];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ fact, assessment: null, model: { status: "unavailable", modelVersion: "m1", reasons }, notices: [] }, { status: 201 })),
    );
    await fillAndSubmit();
    expect(await screen.findByText("No risk score: the risk model could not check this transaction.")).toBeInTheDocument();
    expect(screen.getByText(reasons[0])).toBeInTheDocument();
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

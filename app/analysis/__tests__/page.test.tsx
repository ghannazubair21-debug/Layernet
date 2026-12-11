import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/analysis/page";
import { STORAGE_KEY } from "@/lib/transactionStorage";
import { modelView } from "@/lib/__tests__/fixtures/transactions";

const TIMESTAMP = "2026-01-15T12:00";

/** The dev-only local mode asks /api/model/score; the test stands in for the server's reply. */
function stubScore(reply: unknown) {
  const fetchMock = vi.fn(async () => Response.json(reply));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("transaction analysis form", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("shows validation feedback when required fields are missing", async () => {
    const user = userEvent.setup();
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(screen.getByText("Transaction ID is required")).toBeInTheDocument();
    expect(screen.getByText("Amount must be a finite number greater than 0")).toBeInTheDocument();
    expect(screen.getByText("Location is required")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid timestamp")).toBeInTheDocument();
    expect(
      screen.getByText("Fill the form and click Analyze to score the transaction with the trained model and see its evidence."),
    ).toBeInTheDocument();
  });

  it("moves focus to the first invalid field after a failed submit", async () => {
    const user = userEvent.setup();
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));
    expect(screen.getByLabelText("Transaction ID")).toHaveFocus();

    await user.type(screen.getByLabelText("Transaction ID"), "TX-FOCUS-1");
    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));
    expect(screen.getByLabelText("Amount")).toHaveFocus();
  });

  it("rejects whitespace-only transaction IDs and locations", async () => {
    const user = userEvent.setup();
    render(<Page />);

    await user.type(screen.getByLabelText("Transaction ID"), "   ");
    await user.type(screen.getByLabelText("Amount"), "100");
    await user.type(screen.getByLabelText("Location"), "   ");
    fireEvent.change(screen.getByLabelText("Timestamp", { exact: false }), { target: { value: TIMESTAMP } });
    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(screen.getByText("Transaction ID is required")).toBeInTheDocument();
    expect(screen.getByText("Location is required")).toBeInTheDocument();
    expect(screen.queryByText("Transaction saved to this browser's History.")).not.toBeInTheDocument();
  });

  it("submits valid details, shows the model's score, decision and evidence, and saves it locally", async () => {
    const user = userEvent.setup();
    const fetchMock = stubScore({ assessment: modelView(0.61, "Review"), unavailable: null });
    render(<Page />);

    await user.type(screen.getByLabelText("Transaction ID"), "TX-TEST-1");
    await user.type(screen.getByLabelText("Account / User ID (optional)"), "C1");
    await user.type(screen.getByLabelText("Amount"), "10000");
    await user.type(screen.getByLabelText("Location"), "Lagos, NG");
    fireEvent.change(screen.getByLabelText("Timestamp", { exact: false }), { target: { value: TIMESTAMP } });
    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(await screen.findByText("Transaction saved to this browser's History.")).toBeInTheDocument();
    expect(screen.getByText(/Decision:/)).toHaveTextContent("Review");
    expect(screen.getAllByText("0.610").length).toBeGreaterThan(0);
    expect(screen.getByText("test-fixture-untrained-v1")).toBeInTheDocument();
    expect(screen.getByText("Test rationale.")).toBeInTheDocument();
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { current: Record<string, unknown> };
    expect(body.current).not.toHaveProperty("riskScore");
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as Array<{ assessment: { score: number } | null }>;
    expect(saved[0].assessment?.score).toBe(0.61);
  });

  it("shows why the model could not score and saves the record as not scored", async () => {
    const user = userEvent.setup();
    stubScore({ assessment: null, unavailable: { modelVersion: "m1", reasons: ["Currency must be USD (got PKR)."] } });
    render(<Page />);

    const currency = screen.getByLabelText("Currency");
    expect(currency).toHaveValue("PKR");
    expect(currency).toHaveAccessibleDescription(/never converted/);

    await user.type(screen.getByLabelText("Transaction ID"), "TX-CUR-UI");
    await user.type(screen.getByLabelText("Amount"), "10000");
    await user.type(screen.getByLabelText("Location"), "Karachi, PK");
    fireEvent.change(screen.getByLabelText("Timestamp", { exact: false }), { target: { value: TIMESTAMP } });
    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(await screen.findByText("Currency must be USD (got PKR).")).toBeInTheDocument();
    expect(screen.getByText("Model score unavailable — no risk score was produced.")).toBeInTheDocument();
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as Array<{ amount: number; currency?: string; assessment: unknown }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ amount: 10000, currency: "PKR", assessment: null });
  });
});

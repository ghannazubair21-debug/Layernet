import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/analysis/page";

vi.mock("@/lib/transactionStorage", () => ({
  saveTransaction: vi.fn(),
}));

describe("transaction analysis form", () => {
  beforeEach(() => vi.useRealTimers());

  it("shows validation feedback when required fields are missing", async () => {
    const user = userEvent.setup();
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(screen.getByText("Transaction ID is required")).toBeInTheDocument();
    expect(screen.getByText("Amount must be greater than 0")).toBeInTheDocument();
    expect(screen.getByText("Location is required")).toBeInTheDocument();
    expect(screen.getByText("Fill the form and click Analyze to receive a deterministic mock assessment.")).toBeInTheDocument();
  });

  it("submits valid transaction details and renders the saved analysis result", async () => {
    const user = userEvent.setup();
    render(<Page />);

    await user.type(screen.getByLabelText("Transaction ID"), "TX-TEST-1");
    await user.type(screen.getByLabelText("Amount"), "10000");
    await user.type(screen.getByLabelText("Location"), "Lagos, NG");
    await user.selectOptions(screen.getByLabelText("Transaction Type"), "Withdrawal");
    await user.selectOptions(screen.getByLabelText("Device / Channel"), "Mobile");
    await user.click(screen.getByRole("button", { name: "Analyze Transaction" }));

    expect(await screen.findByText(/Risk:\s*High/)).toBeInTheDocument();
    expect(screen.getByText(/Score:\s*85/)).toBeInTheDocument();
    expect(screen.getByText("Transaction analyzed and saved to History.")).toBeInTheDocument();
    expect(screen.getByText("High-risk country of origin")).toBeInTheDocument();
  });
});

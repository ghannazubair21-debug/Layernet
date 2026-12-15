import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import TransactionTable from "@/components/TransactionTable";
import type { Transaction } from "@/lib/types";
import { legacyTransaction, modelView, scoredTransaction, unscoredTransaction } from "@/lib/__tests__/fixtures/transactions";

const base = {
  timestamp: "2026-11-27T10:00:00.000Z",
  amount: 250,
  type: "Purchase",
} as const;

const rows: Transaction[] = [
  scoredTransaction({ ...base, transactionId: "TX-CLEAR" }, modelView(0.12, "Clear")),
  scoredTransaction({ ...base, transactionId: "TX-REVIEW" }, modelView(0.61, "Review")),
  scoredTransaction({ ...base, transactionId: "TX-FLAG" }, modelView(0.93, "Block")),
];

describe("TransactionTable decision labels", () => {
  it("labels the stored status as a decision, never as a human review", () => {
    render(<TransactionTable transactions={rows} />);
    const table = screen.getByRole("table");

    expect(within(table).getByText("Decision")).toBeInTheDocument();
    expect(within(table).queryByText("Status")).not.toBeInTheDocument();
    // One set of decision words everywhere: the same words the Analysis result shows.
    expect(within(table).getByText("Review")).toBeInTheDocument();
    expect(within(table).getByText("Clear")).toBeInTheDocument();
    expect(within(table).getByText("Block")).toBeInTheDocument();
    expect(within(table).queryByText("Flagged")).not.toBeInTheDocument();
    expect(screen.queryByText("Reviewed")).not.toBeInTheDocument();
  });

  it("shows model scores on 0–1, historical rules scores on their own scale, and unscored rows as not scored", () => {
    render(
      <TransactionTable
        transactions={[
          rows[1],
          legacyTransaction({ ...base, transactionId: "TX-OLD" }, 43, "Review"),
          unscoredTransaction({ ...base, transactionId: "TX-NONE" }, ["Currency must be USD."]),
        ]}
      />,
    );
    const table = screen.getByRole("table");
    expect(within(table).getByText("0.610")).toBeInTheDocument();
    expect(within(table).getByText("43 / 100")).toBeInTheDocument();
    expect(within(table).getByText("older rules")).toBeInTheDocument();
    expect(within(table).getAllByText("Not scored").length).toBeGreaterThan(0);
  });

  it("keeps row semantics and exposes a keyboard-operable details button per record", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(<TransactionTable transactions={rows} onRowClick={onRowClick} />);
    const table = screen.getByRole("table");

    expect(within(table).getAllByRole("row")).toHaveLength(rows.length + 1);
    const button = within(table).getByRole("button", { name: "View details for TX-REVIEW" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(expect.objectContaining({ transactionId: "TX-REVIEW" }));
  });

  it("shows the recorded currency and UNKNOWN for legacy records without a currency", () => {
    render(<TransactionTable transactions={[{ ...rows[0], currency: "PKR" }, { ...rows[1] }]} />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("PKR 250.00")).toBeInTheDocument();
    expect(within(table).getByText("250.00 UNKNOWN")).toBeInTheDocument();
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }));

import TransactionForm from "@/components/analysis/TransactionForm";
import AuthForm from "@/components/auth/AuthForm";

describe("transaction form", () => {
  beforeEach(() => {
    push.mockReset();
    vi.stubGlobal("fetch", vi.fn());
  });

  it("labels every field and shows accessible errors without calling the API", async () => {
    render(<TransactionForm />);
    for (const name of [/transaction id/i, /amount/i, /currency/i, /location/i]) expect(screen.getByLabelText(name)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /analy[sz]e/i }));

    const amount = screen.getByLabelText(/amount/i);
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Amount is required.")).toBeInTheDocument();
    expect(screen.getByLabelText(/transaction id/i)).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps inputs controlled", async () => {
    render(<TransactionForm />);
    const location = screen.getByLabelText(/location/i);
    await userEvent.type(location, "Lahore");
    expect(location).toHaveValue("Lahore");
  });
});

describe("sign-up form", () => {
  it("reports each invalid field", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<AuthForm mode="sign-up" />);
    await userEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(screen.getByLabelText(/email/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/password/i)).toHaveAttribute("aria-invalid", "true");
    expect(fetch).not.toHaveBeenCalled();
  });
});

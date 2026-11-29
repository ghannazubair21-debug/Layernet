import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@ai-sdk/react", () => ({ useChat: vi.fn() }));
vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(public options: unknown) {}
  },
}));

import { useChat } from "@ai-sdk/react";
import CaseAssistant, { MAX_SHARED } from "@/components/cases/CaseAssistant";
import type { Transaction } from "@/lib/types";

const mockedUseChat = vi.mocked(useChat);
type ChatReturn = ReturnType<typeof useChat>;
const sendMessage = vi.fn();
const regenerate = vi.fn();

const chat = (overrides: Record<string, unknown> = {}) =>
  ({ id: "c", messages: [], status: "ready", error: undefined, sendMessage, regenerate, stop: vi.fn(), ...overrides }) as unknown as ChatReturn;

const linked = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    recordId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    transaction: { transactionId: `TX-${i}` } as Transaction,
  }));

beforeEach(() => {
  vi.clearAllMocks();
  mockedUseChat.mockReturnValue(chat());
});

describe("CaseAssistant", () => {
  it("says what is and is not sent before anything is asked", () => {
    render(<CaseAssistant caseId="case-1" linked={linked(2)} onUsed={vi.fn()} />);
    expect(screen.getByText(/Only the transactions you tick are sent to Google Gemini/)).toBeInTheDocument();
    expect(screen.getByText(/Account and device references, comments and other cases are never sent/)).toBeInTheDocument();
    expect(screen.getByText(/questions and the replies are not\s+saved/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "TX-0" })).not.toBeChecked();
  });

  it("requires a question and at least one shared transaction", async () => {
    const user = userEvent.setup();
    render(<CaseAssistant caseId="case-1" linked={linked(2)} onUsed={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByText("Write a question for the assistant.")).toBeInTheDocument();
    expect(screen.getByText("Choose at least one transaction to share.")).toBeInTheDocument();
    expect(screen.getByLabelText("Question")).toHaveAttribute("aria-invalid", "true");
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("sends only the ticked transactions' record IDs with the question", async () => {
    const user = userEvent.setup();
    const records = linked(3);
    render(<CaseAssistant caseId="case-1" linked={records} onUsed={vi.fn()} />);
    await user.click(screen.getByRole("checkbox", { name: "TX-2" }));
    await user.click(screen.getByRole("checkbox", { name: "TX-0" }));
    await user.type(screen.getByLabelText("Question"), "What should I check?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    // Case order, not click order.
    expect(sendMessage).toHaveBeenCalledWith({ text: "What should I check?" }, { body: { transactionIds: [records[0].recordId, records[2].recordId] } });
    expect(screen.getByLabelText("Question")).toHaveValue("");
  });

  it(`stops at ${MAX_SHARED} shared transactions`, async () => {
    const user = userEvent.setup();
    render(<CaseAssistant caseId="case-1" linked={linked(MAX_SHARED + 1)} onUsed={vi.fn()} />);
    for (let i = 0; i < MAX_SHARED; i += 1) await user.click(screen.getByRole("checkbox", { name: `TX-${i}` }));
    expect(screen.getByRole("checkbox", { name: `TX-${MAX_SHARED}` })).toBeDisabled();
    expect(screen.getByText(`(${MAX_SHARED} of at most ${MAX_SHARED})`)).toBeInTheDocument();
  });

  it("labels replies as suggestions and retries with the same shared records", async () => {
    const user = userEvent.setup();
    const records = linked(1);
    mockedUseChat.mockReturnValue(chat({
      messages: [{ id: "a", role: "assistant", parts: [{ type: "text", text: "Check the device history." }] }],
      error: new Error("network"),
    }));
    render(<CaseAssistant caseId="case-1" linked={records} onUsed={vi.fn()} />);
    expect(screen.getByText("AI assistant · suggestion, not evidence")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "TX-0" }));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(regenerate).toHaveBeenCalledWith({ body: { transactionIds: [records[0].recordId] } });
  });

  it("talks to this case's assist endpoint and refreshes the history after each answer", () => {
    const onUsed = vi.fn();
    render(<CaseAssistant caseId="case-1" linked={linked(1)} onUsed={onUsed} />);
    const options = mockedUseChat.mock.calls[0][0] as unknown as { transport: { options: { api: string } }; onFinish: () => void; onError: () => void };
    expect(options.transport.options.api).toBe("/api/cases/case-1/assist");
    options.onFinish();
    options.onError();
    expect(onUsed).toHaveBeenCalledTimes(2);
  });
});

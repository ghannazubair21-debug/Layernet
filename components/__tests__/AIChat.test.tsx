import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChat } from "@ai-sdk/react";
import AIChat from "@/components/AIChat";

vi.mock("@ai-sdk/react", () => ({
  useChat: vi.fn(),
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class DefaultChatTransport {
    constructor(public options: { api: string }) {}
  },
}));

const mockedUseChat = vi.mocked(useChat);

type ChatState = {
  messages?: Array<{
    id: string;
    role: "user" | "assistant";
    parts: Array<Record<string, unknown>>;
  }>;
  status?: "ready" | "submitted" | "streaming";
  error?: Error;
  sendMessage?: ReturnType<typeof vi.fn>;
  stop?: ReturnType<typeof vi.fn>;
  regenerate?: ReturnType<typeof vi.fn>;
};

function setChatState(state: ChatState = {}) {
  mockedUseChat.mockReturnValue({
    id: "test-chat",
    messages: [],
    status: "ready",
    setMessages: vi.fn(),
    sendMessage: vi.fn(),
    stop: vi.fn(),
    regenerate: vi.fn(),
    ...state,
  } as unknown as ReturnType<typeof useChat>);
}

const toolOutput = {
  riskScore: 85,
  riskLevel: "high",
  transaction: {
    amount: 4850,
    country: "Pakistan",
    transactionType: "purchase",
  },
  reasons: ["High transaction amount", "Unusual activity detected"],
  recommendation: "Review transaction manually",
};

describe("AIChat", () => {
  beforeEach(() => setChatState());

  it("renders normal user and assistant text messages", () => {
    setChatState({
      messages: [
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text: "Why was this transaction flagged?" }],
        },
        {
          id: "assistant-1",
          role: "assistant",
          parts: [{ type: "text", text: "The amount and activity pattern increased the risk." }],
        },
      ],
    });

    render(<AIChat />);

    expect(screen.getByText("Why was this transaction flagged?")).toBeInTheDocument();
    expect(screen.getByText("The amount and activity pattern increased the risk.")).toBeInTheDocument();
  });

  it("renders the tool input state while transaction details are received", () => {
    setChatState({
      messages: [
        {
          id: "assistant-1",
          role: "assistant",
          parts: [{ type: "tool-scoreTransaction", state: "input-streaming" }],
        },
      ],
    });

    render(<AIChat />);

    expect(screen.getByText(/Analyzing transaction input/)).toBeInTheDocument();
  });

  it("renders a structured risk result with reasons and recommendation", () => {
    setChatState({
      messages: [
        {
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-scoreTransaction",
              state: "output-available",
              output: toolOutput,
            },
          ],
        },
      ],
    });

    render(<AIChat />);

    expect(screen.getByText("85")).toBeInTheDocument();
    expect(screen.getByText("HIGH RISK")).toBeInTheDocument();
    expect(screen.getByText("$4,850")).toBeInTheDocument();
    expect(screen.getByText("Pakistan")).toBeInTheDocument();
    expect(screen.getByText(/High transaction amount/)).toBeInTheDocument();
    expect(screen.getByText("Review transaction manually")).toBeInTheDocument();
  });

  it("renders a tool error for failed risk analysis", () => {
    setChatState({
      messages: [
        {
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-scoreTransaction",
              state: "output-error",
              errorText: "Tool failed",
            },
          ],
        },
      ],
    });

    render(<AIChat />);

    expect(screen.getByText(/Risk analysis failed/)).toBeInTheDocument();
    expect(screen.getByText("The transaction could not be analyzed. Please try again.")).toBeInTheDocument();
  });

  it("shows the pending state while a request is submitted", () => {
    setChatState({ status: "submitted" });

    render(<AIChat />);

    expect(screen.getByText(/Thinking and preparing analysis/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /message the layernet ai/i })).toBeDisabled();
  });

  it("shows the streaming state and allows the user to stop generation", async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    setChatState({ status: "streaming", stop });

    render(<AIChat />);

    expect(screen.getByText("LayerNet is analyzing the transaction.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("shows the error state and retries the request", async () => {
    const user = userEvent.setup();
    const regenerate = vi.fn();
    setChatState({ error: new Error("Network failure"), regenerate });

    render(<AIChat />);

    expect(screen.getByText("AI request failed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  it("sends a trimmed message through the mocked chat hook", async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    setChatState({ sendMessage });

    render(<AIChat />);

    const textbox = screen.getByRole("textbox", { name: /message the layernet ai/i });
    await user.type(textbox, "  Analyze this transaction  ");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(sendMessage).toHaveBeenCalledWith({ text: "Analyze this transaction" });
  });
});

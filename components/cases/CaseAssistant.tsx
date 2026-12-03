"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { workspaceHeaders } from "@/lib/records/workspaceSelection";
import { useMemo, useState } from "react";
import { describeChatError } from "@/lib/chatErrors";
import { describeFinishNote } from "@/lib/chatOutcome";
import type { Transaction } from "@/lib/types";

/** Mirrors MAX_SHARED_TRANSACTIONS in lib/server/assist/sharedContext.ts (the server enforces it). */
export const MAX_SHARED = 10;

const textOf = (message: { parts?: Array<{ type?: string; text?: string }> }) =>
  (message.parts ?? []).filter((part) => part.type === "text").map((part) => part.text ?? "").join("");

/**
 * Asks Gemini about transactions the analyst explicitly shares from this case.
 * Prompts and replies stay in this browser tab; the server records only that
 * the assistant was used and which transactions were shared (D7).
 */
export default function CaseAssistant({
  caseId,
  linked,
  onUsed,
}: {
  caseId: string;
  /** The case's linked transactions, in case order, as the workspace list shows them. */
  linked: Array<{ recordId: string; transaction: Transaction | undefined }>;
  /** Called after each request so the case history shows the new ai_assist_used event. */
  onUsed: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string>();
  const [shareError, setShareError] = useState<string>();

  const transport = useMemo(() => new DefaultChatTransport({ api: `/api/cases/${encodeURIComponent(caseId)}/assist`, headers: workspaceHeaders }), [caseId]);
  const { messages, status, stop, error, sendMessage, regenerate } = useChat({
    transport,
    onFinish: () => onUsed(),
    onError: () => onUsed(),
  });
  const generating = status === "submitted" || status === "streaming";
  const transactionIds = linked.filter(({ recordId }) => selected.has(recordId)).map(({ recordId }) => recordId);

  const toggle = (recordId: string) => {
    setShareError(undefined);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else if (next.size < MAX_SHARED) next.add(recordId);
      return next;
    });
  };

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (generating) return;
    const text = input.trim();
    const noText = text ? undefined : "Write a question for the assistant.";
    const noShare = transactionIds.length ? undefined : "Choose at least one transaction to share.";
    setInputError(noText);
    setShareError(noShare);
    if (noText || noShare) return;
    void sendMessage({ text }, { body: { transactionIds } });
    setInput("");
  };

  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-[var(--surface-strong)] px-3 py-2.5 text-xs leading-5 text-[var(--muted-text)]">
        Only the transactions you tick are sent to Google Gemini: their ID, time, amount, currency, type, channel, location and stored score
        with its factors. Account and device references, comments and other cases are never sent. Your questions and the replies are not
        saved; the case history records that you used the assistant and which transactions you shared. The assistant cannot change any score.
      </p>

      <fieldset aria-describedby={shareError ? "err-assist-share" : "hint-assist-share"}>
        <legend className="text-sm font-medium text-[var(--text)]">
          Share with the assistant <span className="text-xs font-normal text-[var(--muted-text)]">({transactionIds.length} of at most {MAX_SHARED})</span>
        </legend>
        <ul className="mt-1.5 max-h-48 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]">
          {linked.map(({ recordId, transaction }) => (
            <li key={recordId}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-[var(--surface-strong)]">
                <input
                  type="checkbox"
                  checked={selected.has(recordId)}
                  disabled={!selected.has(recordId) && selected.size >= MAX_SHARED}
                  onChange={() => toggle(recordId)}
                  className="size-4 accent-[var(--primary)]"
                />
                <span className="ln-data min-w-0 flex-1 truncate text-sm text-[var(--text)]">{transaction?.transactionId ?? `Record ${recordId.slice(0, 8)}…`}</span>
              </label>
            </li>
          ))}
        </ul>
        {shareError ? (
          <p id="err-assist-share" className="mt-1.5 text-xs font-medium text-[var(--danger)]">{shareError}</p>
        ) : (
          <p id="hint-assist-share" className="mt-1.5 text-xs text-[var(--muted-text)]">Each question shares the ticked transactions again and is recorded.</p>
        )}
      </fieldset>

      {messages.length > 0 ? (
        <div role="log" aria-label="Conversation with the case assistant" className="max-h-96 space-y-3 overflow-y-auto">
          {messages.map((message) => {
            const text = textOf(message);
            const note = message.role === "assistant" ? describeFinishNote(message.metadata) : null;
            if (!text && !note) return null;
            return (
              <div key={message.id} className={message.role === "user" ? "ml-8 rounded-lg bg-[var(--rose-tint)] px-3 py-2" : "mr-8 rounded-lg bg-[var(--surface-strong)] px-3 py-2"}>
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--muted-text)]">{message.role === "user" ? "You" : "AI assistant · suggestion, not evidence"}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text)]">{text}</p>
                {note ? <p className="mt-1 text-xs text-[var(--muted-text)]">{note}</p> : null}
              </div>
            );
          })}
          {status === "submitted" ? <p className="text-sm text-[var(--muted-text)]">Thinking…</p> : null}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-tint)] px-3 py-2.5 text-sm text-[var(--text)]">
          <p>{describeChatError(error)}</p>
          <button type="button" onClick={() => void regenerate({ body: { transactionIds } })} disabled={transactionIds.length === 0} className="layernet-button mt-2 px-3 py-1.5 text-xs">
            Retry
          </button>
        </div>
      ) : null}

      <form noValidate onSubmit={submit} className="space-y-2" aria-label="Ask the case assistant">
        <label htmlFor="assist-input" className="text-sm font-medium text-[var(--text)]">Question</label>
        <textarea
          id="assist-input"
          rows={3}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (inputError) setInputError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          aria-invalid={Boolean(inputError)}
          aria-describedby={inputError ? "err-assist-input" : undefined}
          placeholder="For example: what should I verify before escalating these transactions?"
          className="block w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--muted-text)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]"
        />
        {inputError ? <p id="err-assist-input" className="text-xs font-medium text-[var(--danger)]">{inputError}</p> : null}
        <div className="flex gap-2">
          {generating ? (
            <button type="button" onClick={() => void stop()} className="layernet-button px-4 py-2 text-sm">Stop</button>
          ) : (
            <button type="submit" className="layernet-button layernet-button--primary px-4 py-2 text-sm">Ask</button>
          )}
        </div>
      </form>
    </div>
  );
}

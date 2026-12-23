import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/review-queue/page";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";
import { buildModelAssessment } from "@/lib/server/ml/modelAssessment";
import { loadTestModel } from "@/lib/server/ml/__tests__/testModel";
import type { TransactionFact } from "@/lib/domain/contracts";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
function item(n: number, decision: "Review" | "Block", score: number) {
  const fact: TransactionFact = {
    id: uuid(n), workspaceId: uuid(9), sourceTransactionId: `TX-${n}`, eventTime: "2026-01-15T12:00:00.000Z", amount: 250, currency: "USD", type: "Purchase",
    accountRef: "hmac1:a", channel: "Web", location: null, deviceRef: null,
    provenance: { kind: "csv-upload", uploadedBy: uuid(8), uploadBatchId: uuid(7) }, ingestedAt: "2026-01-15T12:00:01.000Z",
  };
  const loaded = loadTestModel();
  if (!loaded.ok) throw new Error(loaded.reason);
  const { assessment } = buildModelAssessment(loaded.model, fact, { time: fact.eventTime, amount: 250, channel: "web" }, [], { historyAvailable: 0, historyExcluded: [] }, new Date("2026-01-15T12:00:02Z"));
  const [first, ...rest] = assessment.explanation!.contributions;
  const contributions = [{ ...first, label: "Amount", shapley: 2.5 }, ...rest.map((c) => ({ ...c, shapley: 0 }))];
  return { fact, latestPrimaryAssessment: { ...assessment, decision, score, explanation: { ...assessment.explanation!, contributions } } };
}

let opened: unknown[];
function stub(permissions: string[], queue: () => Response) {
  opened = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/review-queue") return queue();
    if (url === "/api/cases") {
      opened.push(JSON.parse(String(init?.body)));
      return Response.json({ case: { id: "case-1" } }, { status: 201 });
    }
    return Response.json({ workspace: { id: "w", name: "W" }, me: { userId: "u", role: "analyst", permissions }, members: [] });
  }));
}
const show = () => {
  render(<RecordsModeProvider mode="server"><Page /></RecordsModeProvider>);
  return userEvent.setup();
};
const two = () => Response.json({ items: [item(1, "Block", 0.95), item(2, "Review", 0.6)], total: 2 });

beforeEach(() => push.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("Review queue", () => {
  it("shows the decision, score and main reason, and opens a case for the selected transactions", async () => {
    stub(["case.create"], two);
    const user = show();
    const rows = within(await screen.findByRole("list", { name: "Transactions waiting for review" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/TX-1Block0\.950Amount raised the risk a lot/);
    expect(rows[1]).toHaveTextContent(/TX-2Review0\.600/);
    expect(screen.getByRole("heading", { name: "2 waiting" })).toBeInTheDocument();

    await user.click(await screen.findByRole("checkbox", { name: "Select TX-1" }));
    await user.click(screen.getByRole("button", { name: "Open case" }));
    expect(screen.getByText("Enter a title for the case.")).toBeInTheDocument();
    expect(screen.getByLabelText("Case title")).toHaveFocus();
    expect(opened).toEqual([]);
    await user.type(screen.getByLabelText("Case title"), " Odd spending ");
    await user.click(screen.getByRole("button", { name: "Open case" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/cases/case-1"));
    expect(opened).toEqual([{ title: "Odd spending", transactionIds: [uuid(1)] }]);
  });

  it("lets a viewer read the list and the reasons but not open a case", async () => {
    stub(["case.read"], two);
    const user = show();
    await user.click(await screen.findByRole("button", { name: "Why this score for TX-1" }));
    expect(screen.getByRole("region", { name: "Assessment details" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("says when nothing is waiting", async () => {
    stub([], () => Response.json({ items: [], total: 0 }));
    show();
    expect(await screen.findByText("Nothing is waiting")).toBeInTheDocument();
  });

  it("shows a load failure instead of an empty list", async () => {
    stub([], () => Response.json({ error: "Saved records are unavailable. Retry shortly." }, { status: 503 }));
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Saved records are unavailable");
    expect(screen.queryByText("Nothing is waiting")).not.toBeInTheDocument();
  });
});

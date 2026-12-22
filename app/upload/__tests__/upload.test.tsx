import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/upload/page";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";

const HEADER = "transaction_id,account_id,date_time,amount,currency,type,channel";
const row = (id: string, currency = "USD") => `${id},C-1,2026-01-15T09:30:00Z,10.50,${currency},Purchase,Web`;
/** jsdom has no File.text(), which every supported browser has. */
const textFile = (text: string) => Object.assign(new File([text], "bank.csv", { type: "text/csv" }), { text: async () => text });
const csv = (...lines: string[]) => textFile([HEADER, ...lines].join("\n"));

type Sent = { sourceTransactionId: string };
function stubServer(permissions: string[], upload: (records: Sent[], call: number) => Response = (records) => Response.json({
  uploadBatchId: "b", referencesDropped: 0,
  results: records.map((r, index) => ({ index, sourceTransactionId: r.sourceTransactionId, status: "scored", transactionId: r.sourceTransactionId, decision: "Clear", score: 0.1 })),
}, { status: 201 })) {
  const batches: Sent[][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/transactions/upload") {
      const { records } = JSON.parse(String(init?.body)) as { records: Sent[] };
      batches.push(records);
      return upload(records, batches.length);
    }
    return Response.json({ workspace: { id: "w", name: "W" }, me: { userId: "u", role: "analyst", permissions }, members: [] });
  }));
  return batches;
}
const ANALYST = ["transaction.create", "assessment.create"];
const open = () => {
  render(<RecordsModeProvider mode="server"><Page /></RecordsModeProvider>);
  return userEvent.setup();
};

afterEach(() => vi.unstubAllGlobals());

describe("Upload CSV", () => {
  it("shows the check first, saves nothing until asked, then shows each outcome with its reason", async () => {
    const batches = stubServer(ANALYST, (records) => Response.json({
      uploadBatchId: "b", referencesDropped: 0,
      results: [
        { index: 0, sourceTransactionId: records[0].sourceTransactionId, status: "scored", transactionId: "1", decision: "Block", score: 0.91 },
        { index: 1, sourceTransactionId: records[1].sourceTransactionId, status: "unscored", transactionId: "2", reasons: ["PKR is not converted."] },
        { index: 2, sourceTransactionId: records[2].sourceTransactionId, status: "duplicate" },
      ],
    }, { status: 201 }));
    const user = open();
    await user.upload(screen.getByLabelText("CSV file"), csv(row("A"), row("B", "PKR"), row("C"), "D,C-1,yesterday,5,USD,Purchase,Web"));
    expect(await screen.findByText("3 rows ready.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Rows with problems" })).getByText(/Date and time must look like/)).toHaveTextContent("Line 5 (D)");
    expect(batches).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Save and check 3 rows" }));
    const items = within(await screen.findByRole("list", { name: "Uploaded rows" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toEqual(["A · Block (0.910)", "B · Not scored: PKR is not converted.", "C · Already saved. Not changed."]);
    expect(screen.getByRole("link", { name: "Review 1 flagged transaction" })).toHaveAttribute("href", "/review-queue");
  });

  it("sends at most 25 rows per request, and says what was finished when a later request fails", async () => {
    const ok = (records: Sent[]) => Response.json({ uploadBatchId: "b", referencesDropped: 0, results: records.map((r, index) => ({ index, sourceTransactionId: r.sourceTransactionId, status: "duplicate" })) }, { status: 201 });
    const batches = stubServer(ANALYST, (records, call) => (call < 3 ? ok(records) : Response.json({ error: "Too many requests. Retry later." }, { status: 429 })));
    const user = open();
    await user.upload(screen.getByLabelText("CSV file"), csv(...Array.from({ length: 60 }, (_, i) => row(`T${i}`))));
    await user.click(await screen.findByRole("button", { name: "Save and check 60 rows" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Retry later. 50 of 60 rows finished. You can upload the same file again");
    expect(batches.map((batch) => batch.length)).toEqual([25, 25, 10]);
  });

  it("explains an unusable file next to the field and offers no upload", async () => {
    const batches = stubServer(ANALYST);
    const user = open();
    await user.upload(screen.getByLabelText("CSV file"), textFile("a,b\n1,2"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Missing: transaction_id, date_time, amount, currency, type.");
    expect(screen.getByLabelText("CSV file")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("button", { name: /Save and check/ })).not.toBeInTheDocument();
    expect(batches).toHaveLength(0);
  });

  it("offers no file field to a role that cannot add transactions", async () => {
    stubServer(["transaction.read"]);
    open();
    expect(await screen.findByText(/Your role can view transactions but not add them/)).toBeInTheDocument();
    expect(screen.queryByLabelText("CSV file")).not.toBeInTheDocument();
  });
});

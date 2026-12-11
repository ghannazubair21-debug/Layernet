import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";

const nav = vi.hoisted(() => ({ id: "", search: new URLSearchParams(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: nav.id }),
  useSearchParams: () => nav.search,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => "/cases",
}));

const { default: CaseDetailPage } = await import("@/app/cases/[id]/page");
const { default: CasesPage } = await import("@/app/cases/page");

const ME = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const CASE_ID = "33333333-3333-4333-8333-333333333333";
const FACT_A = "44444444-4444-4444-8444-444444444444";
const FACT_B = "55555555-5555-4555-8555-555555555555";
const WS = "66666666-6666-4666-8666-666666666666";

const ALL_PERMISSIONS = ["transaction.read", "assessment.read", "case.read", "case.create", "case.comment", "case.assign", "case.close"];
const context = (role: "admin" | "viewer") => ({
  workspace: { id: WS, name: "Fraud team" },
  me: { userId: ME, displayName: "Me", role, permissions: role === "admin" ? ALL_PERMISSIONS : ["transaction.read", "assessment.read", "case.read"] },
  members: [
    { userId: LEAD, displayName: "Ayesha Lead", role: "lead", disabled: false },
    { userId: ME, displayName: "Me", role, disabled: false },
  ],
});

const fact = (id: string, source: string) => ({
  fact: {
    id, workspaceId: WS, sourceTransactionId: source, eventTime: "2026-11-28T10:00:00.000Z", amount: 1200, currency: "PKR",
    type: "Transfer", accountRef: null, channel: "Web", location: "Lahore", deviceRef: null,
    provenance: { kind: "manual-entry", enteredBy: ME }, ingestedAt: "2026-11-28T10:00:01.000Z",
  },
  latestPrimaryAssessment: {
    id: `a-${id}`, workspaceId: WS, transactionId: id,
    assessor: { kind: "model", family: "temporal-transformer", modelVersion: "m-v1", artifactSha256: "b".repeat(64) },
    mode: "primary", featureSchemaVersion: "layernet.account-sequence.v1", inputSha256: "c".repeat(64),
    score: 0.81, scoreScale: { min: 0, max: 1 }, scoreSemantics: "uncalibrated-model-score", calibrationRef: null, threshold: 0.5,
    decision: "Block", factors: [], limitations: [], explanation: null,
    assessedAt: "2026-11-28T10:00:01.000Z", recordedAt: "2026-11-28T10:00:01.000Z", legacyImport: false,
  },
});

const event = (type: string, extra: Record<string, unknown>, at = "2026-11-28T11:00:00.000Z") => ({
  id: `${type}-${at}`, workspaceId: WS, caseId: CASE_ID, actorUserId: ME, type, occurredAt: at, ...extra,
});

function openDetail() {
  return {
    case: {
      id: CASE_ID, workspaceId: WS, title: "Card testing on ACC-7", status: "open", transactionIds: [FACT_A],
      assigneeUserId: null as string | null, openedBy: ME, openedAt: "2026-11-28T11:00:00.000Z", closedAt: null as string | null, disposition: null as string | null,
    },
    events: [event("case_opened", { title: "Card testing on ACC-7" }), event("transaction_linked", { transactionId: FACT_A })],
  };
}

/** A fake records API. Every request is recorded; `respond` can override one route. */
function serve(role: "admin" | "viewer", respond: Partial<Record<string, (init?: RequestInit) => Response>> = {}) {
  let detail = openDetail();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = `${init?.method ?? "GET"} ${url.split("?")[0]}`;
    if (respond[key]) return respond[key]!(init);
    if (key === "GET /api/workspace") return Response.json(context(role));
    if (key === "GET /api/transactions") return Response.json({ items: [fact(FACT_A, "TX-CARD-1"), fact(FACT_B, "TX-CARD-2")] });
    if (key === "GET /api/cases") return Response.json({ items: [detail.case] });
    if (key === `GET /api/cases/${CASE_ID}`) return Response.json(detail);
    if (key === `POST /api/cases/${CASE_ID}/events`) {
      const change = JSON.parse(String(init?.body));
      if (change.kind === "close") {
        detail = {
          case: { ...detail.case, status: "closed", closedAt: "2026-11-28T12:00:00.000Z", disposition: change.disposition },
          events: [...detail.events, event("case_closed", { disposition: change.disposition, rationale: change.rationale }, "2026-11-28T12:00:00.000Z")],
        };
      }
      return Response.json(detail);
    }
    if (key === "POST /api/cases") return Response.json(detail, { status: 201 });
    return Response.json({ error: `unexpected ${key}` }, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const posts = (calls: Array<{ url: string; init?: RequestInit }>) => calls.filter((c) => c.init?.method === "POST");

beforeEach(() => {
  nav.id = CASE_ID;
  nav.search = new URLSearchParams();
  nav.push.mockReset();
  nav.replace.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const renderServer = (ui: React.ReactElement) => render(<RecordsModeProvider mode="server">{ui}</RecordsModeProvider>);

describe("case detail", () => {
  it("shows the case, its transactions by source id, and its history with names", async () => {
    serve("admin");
    renderServer(<CaseDetailPage />);
    expect(await screen.findByRole("heading", { name: "Card testing on ACC-7" })).toBeInTheDocument();
    expect(await screen.findByText("TX-CARD-1")).toBeInTheDocument();
    const history = (await screen.findAllByRole("listitem")).filter((li) => li.className.includes("border-l-2"));
    expect(history.map((li) => li.querySelector("p")?.textContent)).toEqual([
      "You opened the case “Card testing on ACC-7”",
      "You linked TX-CARD-1",
    ]);
  });

  it("validates the close form before sending, then records the conclusion", async () => {
    const calls = serve("admin");
    const user = userEvent.setup();
    renderServer(<CaseDetailPage />);
    const form = await screen.findByRole("form", { name: "Close the case" });

    await user.click(within(form).getByRole("button", { name: "Close case" }));
    expect(within(form).getByLabelText("Conclusion", { exact: false })).toHaveAttribute("aria-invalid", "true");
    expect(within(form).getByText("Choose a conclusion.")).toBeInTheDocument();
    expect(within(form).getByLabelText("Rationale", { exact: false })).toHaveAttribute("aria-invalid", "true");
    expect(posts(calls)).toHaveLength(0);

    await user.selectOptions(within(form).getByLabelText("Conclusion", { exact: false }), "not_fraud");
    await user.type(within(form).getByLabelText("Rationale", { exact: false }), "Customer confirmed the purchases.");
    await user.click(within(form).getByRole("button", { name: "Close case" }));

    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(JSON.parse(String(posts(calls)[0].init?.body))).toEqual({ kind: "close", disposition: "not_fraud", rationale: "Customer confirmed the purchases." });
    expect(await screen.findByText("Customer confirmed the purchases.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Saved to the case history.");
    expect(screen.getByRole("button", { name: "Reopen (In review)" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Close the case" })).not.toBeInTheDocument();
  });

  it("gives a viewer a read-only case", async () => {
    serve("viewer");
    renderServer(<CaseDetailPage />);
    expect(await screen.findByText(/Your role \(viewer\) can read cases but not change them/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add a comment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Close the case" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Move to/ })).not.toBeInTheDocument();
  });

  it("shows the server's refusal without pretending the change was saved", async () => {
    serve("admin", { [`POST /api/cases/${CASE_ID}/events`]: () => Response.json({ error: "Too many requests. Retry later." }, { status: 429 }) });
    const user = userEvent.setup();
    renderServer(<CaseDetailPage />);
    await user.click(await screen.findByRole("button", { name: "Move to In review" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Retry later.");
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
  });

  it("reports a case from another workspace as not found", async () => {
    serve("admin", { [`GET /api/cases/${CASE_ID}`]: () => Response.json({ error: "Case not found." }, { status: 404 }) });
    renderServer(<CaseDetailPage />);
    expect(await screen.findByText("Case not found")).toBeInTheDocument();
  });
});

describe("cases list and new case", () => {
  it("lists cases with status and opens a new case for the transaction chosen in History", async () => {
    nav.search = new URLSearchParams({ new: FACT_B });
    const calls = serve("admin");
    const user = userEvent.setup();
    renderServer(<CasesPage />);

    expect(await screen.findByRole("link", { name: /Card testing on ACC-7/ })).toHaveAttribute("href", `/cases/${CASE_ID}`);
    const form = await screen.findByRole("form", { name: "Open a new case" });
    expect(await within(form).findByText("1 selected")).toBeInTheDocument();

    await user.click(within(form).getByRole("button", { name: "Open case" }));
    expect(within(form).getByLabelText("Case title", { exact: false })).toHaveAttribute("aria-invalid", "true");
    expect(posts(calls)).toHaveLength(0);

    await user.type(within(form).getByLabelText("Case title", { exact: false }), "  Mule pattern  ");
    await user.click(within(form).getByRole("button", { name: "Open case" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/cases/${CASE_ID}`));
    expect(JSON.parse(String(posts(calls)[0].init?.body))).toEqual({ title: "Mule pattern", transactionIds: [FACT_B] });
  });

  it("requires at least one transaction", async () => {
    const calls = serve("admin");
    const user = userEvent.setup();
    renderServer(<CasesPage />);
    await user.click(await screen.findByRole("button", { name: "New case" }));
    const form = await screen.findByRole("form", { name: "Open a new case" });
    await user.type(within(form).getByLabelText("Case title", { exact: false }), "Empty");
    await user.click(within(form).getByRole("button", { name: "Open case" }));
    expect(within(form).getByText("Select at least one transaction.")).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it("explains that cases need sign-in in browser-only mode", () => {
    render(<RecordsModeProvider mode="local"><CasesPage /></RecordsModeProvider>);
    expect(screen.getByText("Cases need a signed-in workspace")).toBeInTheDocument();
  });
});

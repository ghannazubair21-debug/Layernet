import { afterEach, describe, expect, it, vi } from "vitest";
import { CASE_STATUSES, canTransitionCase } from "@/lib/domain/contracts";
import { STATUS_MOVES, changeCase, fetchCases, memberName } from "../cases";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("case client", () => {
  it("offers only moves the domain allows, and never closing (that needs a conclusion)", () => {
    for (const from of CASE_STATUSES) {
      for (const to of STATUS_MOVES[from]) expect(canTransitionCase(from, to)).toBe(true);
      expect(STATUS_MOVES[from]).not.toContain("closed");
      const allowed = CASE_STATUSES.filter((to) => to !== "closed" && canTransitionCase(from, to));
      expect([...STATUS_MOVES[from]].sort()).toEqual(allowed.sort());
    }
  });

  it("names members, the caller and empty assignments", () => {
    const members = [{ userId: "u1", displayName: "Ayesha", role: "lead" as const, disabled: false }];
    expect(memberName(members, "u1")).toBe("Ayesha");
    expect(memberName(members, "u1", "u1")).toBe("You");
    expect(memberName(members, null)).toBe("Unassigned");
    expect(memberName(members, "gone")).toBe("Former member");
  });

  it("sends a change as JSON to the case's events route and surfaces the server's reason", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ error: "A case cannot move from escalated to open." }, { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(changeCase("c-1", { kind: "status", to: "open" })).rejects.toThrow("A case cannot move from escalated to open.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/cases/c-1/events");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ kind: "status", to: "open" });
  });

  it("filters the list by status in the query string", async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => Response.json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchCases("in_review");
    await fetchCases();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/cases?status=in_review", "/api/cases"]);
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ListCapNotice from "@/components/ListCapNotice";
import { SERVER_LIST_LIMIT } from "@/lib/records/serverRecords";
import { isListCapped, recordCountText, recordStoreLabel, savedRecordPlace } from "@/lib/records/recordsWording";

describe("records wording (G6, G7)", () => {
  it("never says 'this browser' or 'local vault' when signed in", () => {
    expect(savedRecordPlace("server")).toBe("in your workspace");
    expect(recordStoreLabel("server")).toBe("Workspace");
    expect(savedRecordPlace("local")).toBe("in this browser");
    expect(recordStoreLabel("local")).toBe("This browser");
  });

  it("marks a signed-in list as capped at the server limit only", () => {
    expect(isListCapped("server", SERVER_LIST_LIMIT)).toBe(true);
    expect(isListCapped("server", SERVER_LIST_LIMIT - 1)).toBe(false);
    expect(isListCapped("local", SERVER_LIST_LIMIT + 10)).toBe(false);
    expect(recordCountText("server", SERVER_LIST_LIMIT)).toBe(`${SERVER_LIST_LIMIT}+`);
    expect(recordCountText("server", 12)).toBe("12");
  });

  it("shows the cap notice only when the list is capped", () => {
    const { rerender } = render(<ListCapNotice mode="server" count={SERVER_LIST_LIMIT} />);
    expect(screen.getByRole("note")).toHaveTextContent(`Showing the ${SERVER_LIST_LIMIT} most recent records.`);
    rerender(<ListCapNotice mode="server" count={3} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});

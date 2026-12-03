import { describe, expect, it } from "vitest";
import { analyzeTransaction } from "@/lib/fraudAnalysis";
import { parseCsv, recordsFromCsv, recordsFromJsonText, recordsFromJsonValue } from "@/lib/ingestion/parse";
import { CSV_TEMPLATE, FIELD_NAMES, MAX_BATCH_ROWS, detectFormat } from "@/lib/ingestion/spec";
import { prepareTransaction, pseudonymiseInput } from "@/lib/server/transactions/ingest";
import { TransactionInputSchema } from "@/lib/validation/transaction";
import { syntheticTransactions } from "../support/fixtures";

const HEADER = FIELD_NAMES.join(",");

describe("CSV parser", () => {
  it("handles quotes, escaped quotes, embedded commas and line breaks, CRLF and a BOM", () => {
    const result = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n1,2,3');
    expect(result).toEqual({ ok: true, rows: [["a", "b", "c"], ["x, y", 'say "hi"', "line1\nline2"], ["1", "2", "3"]] });
  });

  it("ignores blank lines and a missing final newline", () => {
    expect(parseCsv("a,b\n\n1,2\n\n")).toEqual({ ok: true, rows: [["a", "b"], ["1", "2"]] });
  });

  it.each([
    ['a,b\n"unclosed,2\n', /never closed/],
    ['a,b\n"x"y,2\n', /after a closing quote/],
    ['a,b\nx"y,2\n', /inside an unquoted value/],
  ])("reports malformed quoting (%#)", (text, message) => {
    const result = parseCsv(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe("CSV records", () => {
  it("maps columns to fields, converts the amount and leaves blank optional values out", () => {
    const result = recordsFromCsv(`${HEADER}\nT-1,2026-01-01T00:00:00Z,1500.25,PKR,Purchase,Web,Lahore,,\n`);
    expect(result).toEqual({
      ok: true,
      records: [{ rowNumber: 1, issues: [], value: { sourceTransactionId: "T-1", eventTime: "2026-01-01T00:00:00Z", amount: 1500.25, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore" } }],
    });
  });

  it("keeps a non-numeric amount as text so validation explains it", () => {
    const result = recordsFromCsv(`${HEADER}\nT-1,2026-01-01T00:00:00Z,"1,500",PKR,Purchase,Web,Lahore,,\n`);
    expect(result.ok && result.records[0].value?.amount).toBe("1,500");
  });

  it("flags rows with the wrong number of values", () => {
    const result = recordsFromCsv(`${HEADER}\nT-1,2026-01-01T00:00:00Z,1\n`);
    expect(result.ok && result.records[0]).toMatchObject({ value: null, issues: [{ message: expect.stringMatching(/3 values, but the header has 9/) }] });
  });

  it.each([
    [`${HEADER},${"colour"}`, /Unknown column: "colour"/],
    [`${HEADER},score`, /"score" cannot be supplied/],
    ["sourceTransactionId,eventTime", /Missing required columns: amount, currency, type, channel, location/],
    [`${HEADER.replace("amount", "Amount")}`, /Unknown column: "Amount".*case-sensitive/],
    ["sourceTransactionId,sourceTransactionId", /more than once/],
  ])("rejects header %#", (header, message) => {
    const result = recordsFromCsv(`${header}\n`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("enforces the row limit", () => {
    const rows = Array.from({ length: MAX_BATCH_ROWS + 1 }, () => "x").join("\n");
    const result = recordsFromCsv(`${HEADER}\n${rows}`);
    expect(result.ok).toBe(false);
  });

  it("the template is exactly the header row", () => {
    expect(CSV_TEMPLATE).toBe(`${HEADER}\r\n`);
  });
});

describe("JSON collections", () => {
  it("accepts an array or { transactions: [] }", () => {
    expect(recordsFromJsonValue([{ a: 1 }]).ok).toBe(true);
    expect(recordsFromJsonValue({ transactions: [{ a: 1 }] }).ok).toBe(true);
  });

  it.each([
    [{ transactions: [] }, /no transactions/],
    [{ transactions: {} }, /must be an array/],
    [{ transactions: [], workspaceId: "x" }, /Unknown top-level field "workspaceId"/],
    ["text", /Send/],
  ])("rejects %j", (document, message) => {
    const result = recordsFromJsonValue(document);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("rejects invalid JSON text and flags server-calculated fields per row", () => {
    expect(recordsFromJsonText("{").ok).toBe(false);
    const result = recordsFromJsonText(JSON.stringify([{ decision: "Clear" }, 5]));
    expect(result.ok && result.records.map((record) => record.issues[0]?.message)).toEqual([
      expect.stringMatching(/"decision" cannot be supplied/),
      "Each transaction must be a JSON object.",
    ]);
  });
});

describe("field validation used by every ingestion path", () => {
  const valid = { sourceTransactionId: "V-1", eventTime: "2026-01-01T00:00:00+05:00", amount: 1, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore" };
  it.each([
    ["lower-case currency", { currency: "pkr" }, "currency"],
    ["4-letter currency", { currency: "PKRS" }, "currency"],
    ["timestamp without offset", { eventTime: "2026-01-01T00:00:00" }, "eventTime"],
    ["timestamp in the future", { eventTime: "2999-01-01T00:00:00Z" }, "eventTime"],
    ["timestamp before 2000", { eventTime: "1999-12-31T23:59:59Z" }, "eventTime"],
    ["zero amount", { amount: 0 }, "amount"],
  ])("rejects %s", (_label, patch, path) => {
    const result = TransactionInputSchema.safeParse({ ...valid, ...patch });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path[0]).toBe(path);
  });

  it("normalises an offset timestamp to UTC", () => {
    expect(TransactionInputSchema.parse(valid).eventTime).toBe("2025-12-31T19:00:00.000Z");
  });

  it("recognises formats by extension first, then content type", () => {
    expect(detectFormat("a.CSV", "application/json")).toBe("csv");
    expect(detectFormat("a.json", null)).toBe("json");
    expect(detectFormat(null, "text/csv; charset=utf-8")).toBe("csv");
    expect(detectFormat("a.xlsx", "application/vnd.ms-excel")).toBeNull();
  });
});

describe("risk-score consistency", () => {
  it("prepareTransaction (all ingestion paths) scores exactly like the rules baseline", () => {
    for (const row of syntheticTransactions(10, 50, 99)) {
      const valid = TransactionInputSchema.parse(row);
      const { input } = pseudonymiseInput(valid, "unit-test-key-0123456789-abcdefghijklmnop");
      const prepared = prepareTransaction("00000000-0000-4000-8000-000000000000", input, new Date("2026-12-01T00:00:00Z"));
      const expected = analyzeTransaction({ transactionId: valid.sourceTransactionId, timestamp: valid.eventTime, amount: valid.amount, currency: valid.currency, type: valid.type, channel: valid.channel, location: valid.location });
      expect(prepared.assessment.score).toBe(expected.riskScore);
      expect(prepared.assessment.decision).toBe(expected.decision);
      expect(prepared.fact.accountRef).toMatch(/^hmac1:[0-9a-f]{64}$/);
    }
  });
});

describe("timestamp validation messages", () => {
  const base = { sourceTransactionId: "T-1", amount: 10, currency: "PKR", type: "Purchase", channel: "Web", location: "Lahore" };
  const messages = (eventTime: string) => {
    const result = TransactionInputSchema.safeParse({ ...base, eventTime });
    return result.success ? [] : result.error.issues.filter((issue) => issue.path[0] === "eventTime").map((issue) => issue.message);
  };

  it("gives one clear reason for an unparseable date", () => {
    expect(messages("not-a-date")).toEqual(["Enter a valid date and time."]);
  });

  it("still rejects future and pre-2000 dates", () => {
    expect(messages("2999-01-01T00:00:00Z")).toEqual(["The timestamp cannot be in the future."]);
    expect(messages("1999-12-31T23:59:59Z")).toEqual(["The timestamp must be in the year 2000 or later."]);
    expect(messages("2026-03-01T10:00:00Z")).toEqual([]);
  });
});

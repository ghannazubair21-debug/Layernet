import { describe, expect, it } from "vitest";
import { CSV_TEMPLATE, MAX_CSV_ROWS, parseCsv, readDateTime, readTransactionCsv } from "../transactionCsv";

const HEADER = "transaction_id,account_id,date_time,amount,currency,type,channel";
const read = (...lines: string[]) => {
  const result = readTransactionCsv([HEADER, ...lines].join("\n"));
  if (!result.ok) throw new Error(result.error);
  return result;
};
const problemOf = (line: string) => read(line).problems[0]?.messages.join(" ") ?? "";
const good = (id: string, time = "2026-01-15T09:30:00Z") => `${id},C-1,${time},10.50,USD,Purchase,Web`;

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, line breaks in cells and blank lines, and keeps file line numbers", () => {
    expect(parseCsv('a,"b, ""x"""\r\n\r\n"two\r\nlines",d\r\nlast,')).toEqual({
      rows: [
        { line: 1, cells: ["a", 'b, "x"'] },
        { line: 3, cells: ["two\nlines", "d"] },
        { line: 5, cells: ["last", ""] },
      ],
    });
  });

  it.each([["open quote", 'a\n"b', 2], ["quote inside a cell", 'a\nb"c', 2], ["text after a quote", '"a"b', 1]])("rejects an %s", (_name, text, line) => {
    expect(parseCsv(text)).toEqual({ errorLine: line });
  });
});

describe("readDateTime", () => {
  it.each([
    ["2026-01-15T09:30:00Z", "2026-01-15T09:30:00.000Z"],
    ["2026-01-15 09:30+05:00", "2026-01-15T04:30:00.000Z"],
    ["2026-01-15T09:30:00.25-0330", "2026-01-15T13:00:00.250Z"],
  ])("reads %s with its time zone", (text, iso) => {
    expect(readDateTime(text)).toEqual({ iso, local: false });
  });

  it("reads a time without a zone as local time and says so", () => {
    expect(readDateTime("2026-01-15 09:30")).toEqual({ iso: new Date(2026, 0, 15, 9, 30).toISOString(), local: true });
  });

  it.each(["2026-02-30T10:00:00Z", "15/01/2026 09:30", "2026-01-15", "2026-01-15T25:00Z", "2026-01-15T09:30+15:00", "soon"])("refuses %s", (text) => {
    expect(readDateTime(text)).toBeNull();
  });
});

describe("readTransactionCsv", () => {
  it("reads its own template without problems", () => {
    expect(readTransactionCsv(CSV_TEMPLATE)).toMatchObject({ ok: true, problems: [], ignoredColumns: [], localTimeRows: 0, rows: [{ line: 2 }, { line: 3 }] });
  });

  it("orders rows oldest first and tidies only the spelling of known values", () => {
    const result = read(good("B", "2026-01-16T00:00:00Z"), "A,,2026-01-15T00:00:00Z,5,pkr,purchase,pos", "C,,2026-01-17T00:00:00Z,5,USD,Top-up,Kiosk");
    expect(result.rows.map((row) => row.record.sourceTransactionId)).toEqual(["A", "B", "C"]);
    expect(result.rows[0].record).toMatchObject({ currency: "PKR", type: "Purchase", channel: "POS" });
    expect(result.rows[0].record).not.toHaveProperty("accountRef");
    expect(result.rows[2].record).toMatchObject({ type: "Top-up", channel: "Kiosk" });
  });

  it.each([
    [",C-1,2026-01-15T09:30:00Z,1,USD,Purchase,Web", /Transaction ID is missing/],
    ["X,C-1,,1,USD,Purchase,Web", /Date and time is missing/],
    ["X,C-1,2026-01-15T09:30:00Z,,USD,Purchase,Web", /Amount is missing/],
    ['X,C-1,2026-01-15T09:30:00Z,"1,250",USD,Purchase,Web', /plain number/],
    ["X,C-1,2026-01-15T09:30:00Z,-5,USD,Purchase,Web", /plain number/],
    ["X,C-1,2026-01-15T09:30:00Z,1e5,USD,Purchase,Web", /plain number/],
    ["X,C-1,2026-01-15T09:30:00Z,0,USD,Purchase,Web", /above 0/],
    ["X,C-1,2026-01-15T09:30:00Z,1,,Purchase,Web", /never assumed/],
    ["X,C-1,2026-01-15T09:30:00Z,1,$,Purchase,Web", /3-letter/],
    ["X,C-1,2026-01-15T09:30:00Z,1,USD,,Web", /Type is missing/],
    [`${"X".repeat(129)},C-1,2026-01-15T09:30:00Z,1,USD,Purchase,Web`, /longer than 128/],
    ["X,C-1,2026-01-15T09:30:00Z,1,USD,Purchase,Web,extra", /more values/],
  ])("reports a bad row: %s", (line, message) => {
    expect(problemOf(line)).toMatch(message);
  });

  it("keeps the good rows and points at a repeated id by line", () => {
    const result = read(good("A"), good("A"), good("B"));
    expect(result.rows).toHaveLength(2);
    expect(result.problems).toEqual([{ line: 3, sourceTransactionId: "A", messages: ["Transaction ID repeats line 2."] }]);
  });

  it("accepts Excel's byte-order mark, semicolons and differently written headers, and names unused columns", () => {
    const result = readTransactionCsv("\uFEFFTransaction ID;Date-Time;AMOUNT;Currency;Type;Risk Score\r\nA;2026-01-15T09:30:00Z;5;USD;Purchase;0.99\r\n");
    expect(result).toMatchObject({ ok: true, ignoredColumns: ["Risk Score"] });
    if (result.ok) expect(Object.keys(result.rows[0].record).sort()).toEqual(["amount", "currency", "eventTime", "sourceTransactionId", "type"]);
  });

  it.each([
    ["", /empty/],
    [HEADER, /no transactions/],
    ["transaction_id,amount\nA,1", /Missing: date_time, currency, type/],
    [`${HEADER},amount\n${good("A")},1`, /amount appears more than once/],
    [`${HEADER}\nA,"open`, /Line 2 has a quotation mark/],
    ["PK\u0003\u0004\u0000", /UTF-8 CSV/],
    [[HEADER, ...Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => good(`T${i}`))].join("\n"), /Upload at most 1000/],
  ])("refuses a file it cannot use", (text, message) => {
    const result = readTransactionCsv(text);
    expect(result.ok ? "" : result.error).toMatch(message);
  });
});

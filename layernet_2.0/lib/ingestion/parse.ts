/**
 * Parses an uploaded CSV or JSON transaction collection into raw records, one
 * per transaction, without validating field values (that is the transaction
 * schema's job, in the same way as for a single transaction).
 *
 * File-level problems (wrong structure, unknown or server-calculated columns,
 * too many rows) reject the whole file. Row-level problems (wrong number of CSV
 * values, a JSON item that is not an object) are reported per row.
 */
import { FIELD_NAMES, MAX_BATCH_ROWS, REQUIRED_FIELD_NAMES, SERVER_CALCULATED_FIELDS, type UploadFormat } from "./spec";

export type RawRecord = {
  /** 1-based position among the file's transactions (blank CSV lines are not counted). */
  rowNumber: number;
  /** Field values as read from the file, or null when the row is structurally broken. */
  value: Record<string, unknown> | null;
  /** Structural problems with this row (field-level validation happens later). */
  issues: { path: string; message: string }[];
};

export type ParseResult =
  | { ok: true; records: RawRecord[] }
  | { ok: false; error: string };

const forbiddenMessage = (name: string) =>
  `"${name}" cannot be supplied: LayerNet calculates risk scores and decisions on the server.`;

// ---------------------------------------------------------------------------
// CSV (RFC 4180)
// ---------------------------------------------------------------------------

export type CsvParseResult = { ok: true; rows: string[][] } | { ok: false; error: string };

/** Splits CSV text into rows of fields. Quoted fields may contain commas, quotes ("") and line breaks. */
export function parseCsv(text: string): CsvParseResult {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let line = 1;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < input.length) {
    const char = input[i];
    if (char === '"' && field === "") {
      // Quoted field.
      const quoteLine = line;
      i += 1;
      let closed = false;
      while (i < input.length) {
        const inner = input[i];
        if (inner === '"') {
          if (input[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        if (inner === "\n") line += 1;
        field += inner;
        i += 1;
      }
      if (!closed) return { ok: false, error: `Line ${quoteLine}: a quoted value is never closed.` };
      const next = input[i];
      if (next !== undefined && next !== "," && next !== "\n" && next !== "\r") {
        return { ok: false, error: `Line ${line}: unexpected text after a closing quote. Quote the whole value and write quotes inside it as "".` };
      }
      continue;
    }
    if (char === ",") {
      endField();
      i += 1;
      continue;
    }
    if (char === "\r" || char === "\n") {
      endRow();
      i += char === "\r" && input[i + 1] === "\n" ? 2 : 1;
      line += 1;
      continue;
    }
    if (char === '"') {
      return { ok: false, error: `Line ${line}: a quote appears inside an unquoted value. Quote the whole value and write quotes inside it as "".` };
    }
    field += char;
    i += 1;
  }
  if (field !== "" || row.length > 0) endRow();
  // Blank lines are ignored.
  return { ok: true, rows: rows.filter((fields) => !(fields.length === 1 && fields[0].trim() === "")) };
}

/** A plain decimal or exponent number, as written in a CSV cell (no thousands separators). */
const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function csvValue(name: string, cell: string): unknown {
  const trimmed = cell.trim();
  if (trimmed === "") return undefined;
  if (name === "amount") return NUMERIC.test(trimmed) ? Number(trimmed) : trimmed;
  return cell;
}

export function recordsFromCsv(text: string): ParseResult {
  const parsed = parseCsv(text);
  if (!parsed.ok) return parsed;
  const [header, ...dataRows] = parsed.rows;
  if (!header) return { ok: false, error: "The file is empty. Start with the header row from the CSV template." };

  const columns = header.map((name) => name.trim());
  const seen = new Set<string>();
  for (const name of columns) {
    if (name === "") return { ok: false, error: "The header row has an empty column name." };
    if (seen.has(name)) return { ok: false, error: `The column "${name}" appears more than once in the header.` };
    seen.add(name);
  }
  const forbidden = columns.filter((name) => SERVER_CALCULATED_FIELDS.includes(name));
  if (forbidden.length > 0) return { ok: false, error: forbiddenMessage(forbidden[0]) };
  const unknown = columns.filter((name) => !FIELD_NAMES.includes(name));
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown column${unknown.length > 1 ? "s" : ""}: ${unknown.slice(0, 5).map((name) => `"${name.slice(0, 40)}"`).join(", ")}. Column names must match the template exactly (they are case-sensitive).`,
    };
  }
  const missing = REQUIRED_FIELD_NAMES.filter((name) => !columns.includes(name));
  if (missing.length > 0) return { ok: false, error: `Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.` };

  if (dataRows.length === 0) return { ok: false, error: "The file has a header row but no transactions." };
  if (dataRows.length > MAX_BATCH_ROWS) {
    return { ok: false, error: `The file has ${dataRows.length.toLocaleString("en-US")} transactions; the limit is ${MAX_BATCH_ROWS.toLocaleString("en-US")} per batch. Split it into smaller files.` };
  }

  return {
    ok: true,
    records: dataRows.map((cells, index) => {
      const rowNumber = index + 1;
      if (cells.length !== columns.length) {
        return {
          rowNumber,
          value: null,
          issues: [{ path: "", message: `This row has ${cells.length} value${cells.length === 1 ? "" : "s"}, but the header has ${columns.length} columns.` }],
        };
      }
      const value: Record<string, unknown> = {};
      columns.forEach((name, column) => {
        const converted = csvValue(name, cells[column]);
        if (converted !== undefined) value[name] = converted;
      });
      return { rowNumber, value, issues: [] };
    }),
  };
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Accepts `[ {...}, ... ]` or `{ "transactions": [ {...}, ... ] }`. */
export function recordsFromJsonValue(document: unknown): ParseResult {
  let items: unknown;
  if (Array.isArray(document)) items = document;
  else if (isPlainObject(document)) {
    const extra = Object.keys(document).filter((key) => key !== "transactions");
    if (extra.length > 0) return { ok: false, error: `Unknown top-level field "${extra[0].slice(0, 40)}". Send { "transactions": [ ... ] } or a JSON array.` };
    items = document.transactions;
    if (!Array.isArray(items)) return { ok: false, error: `"transactions" must be an array of transaction objects.` };
  } else {
    return { ok: false, error: `Send { "transactions": [ ... ] } or a JSON array of transaction objects.` };
  }
  const list = items as unknown[];
  if (list.length === 0) return { ok: false, error: "The collection contains no transactions." };
  if (list.length > MAX_BATCH_ROWS) {
    return { ok: false, error: `The collection has ${list.length.toLocaleString("en-US")} transactions; the limit is ${MAX_BATCH_ROWS.toLocaleString("en-US")} per batch.` };
  }
  return {
    ok: true,
    records: list.map((item, index) => {
      const rowNumber = index + 1;
      if (!isPlainObject(item)) return { rowNumber, value: null, issues: [{ path: "", message: "Each transaction must be a JSON object." }] };
      const forbidden = Object.keys(item).filter((key) => SERVER_CALCULATED_FIELDS.includes(key));
      return {
        rowNumber,
        value: item,
        issues: forbidden.map((key) => ({ path: key, message: forbiddenMessage(key) })),
      };
    }),
  };
}

export function recordsFromJsonText(text: string): ParseResult {
  let document: unknown;
  try {
    document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }
  return recordsFromJsonValue(document);
}

export function parseUpload(text: string, format: UploadFormat): ParseResult {
  return format === "csv" ? recordsFromCsv(text) : recordsFromJsonText(text);
}

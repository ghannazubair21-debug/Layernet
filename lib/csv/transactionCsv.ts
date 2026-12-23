/**
 * Reads a CSV file of transactions in the browser: parse, check every row, and
 * report each problem with its line in the file. Nothing is scored or guessed
 * here; the server validates every accepted row again.
 */

/** Limits of one file. */
export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_CSV_ROWS = 1000;
/**
 * Rows per request. Scoring with its explanation takes about 0.1–0.25 s a row
 * (measured 2026-12-22: 100 rows took up to 23 s), and a batch is one database
 * transaction that must end well inside the 30 s request lease.
 */
export const UPLOAD_BATCH_ROWS = 25;

export const REQUIRED_COLUMNS = ["transaction_id", "date_time", "amount", "currency", "type"] as const;
export const OPTIONAL_COLUMNS = ["account_id", "channel", "location", "device_id"] as const;
type Column = (typeof REQUIRED_COLUMNS)[number] | (typeof OPTIONAL_COLUMNS)[number];
const COLUMNS: readonly string[] = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];

/** The body of one row as POST /api/transactions/upload expects it. */
export interface UploadRecord {
  sourceTransactionId: string;
  eventTime: string;
  amount: number;
  currency: string;
  type: string;
  accountRef?: string;
  channel?: string;
  location?: string;
  deviceRef?: string;
}

export interface CsvRow {
  /** Line of the file where the row starts; the header is usually line 1. */
  line: number;
  record: UploadRecord;
}

export interface CsvProblem {
  line: number;
  sourceTransactionId: string | null;
  messages: string[];
}

export type CsvResult =
  | { ok: false; error: string }
  | {
      ok: true;
      /** Usable rows, oldest first, so an account's history is saved before it is needed. */
      rows: CsvRow[];
      problems: CsvProblem[];
      ignoredColumns: string[];
      /** Rows whose time had no time zone and was read as this device's local time. */
      localTimeRows: number;
    };

export const CSV_TEMPLATE = [
  "transaction_id,account_id,date_time,amount,currency,type,channel,location,device_id",
  "TX-1001,C-501,2026-01-15T09:30:00Z,42.50,USD,Purchase,POS,Lahore,",
  "TX-1002,C-501,2026-01-16T14:05:00Z,899.00,USD,Purchase,Web,,D-77",
  "",
].join("\r\n");

interface RawRow {
  line: number;
  cells: string[];
}

/** RFC 4180 fields: quoted cells may hold commas, doubled quotes and line breaks. Null when a quote is misplaced. */
export function parseCsv(text: string, delimiter = ","): { rows: RawRow[] } | { errorLine: number } {
  const rows: RawRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let line = 1;
  let rowLine = 1;
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  const endCell = () => {
    cells.push(cell);
    cell = "";
    state = "start";
  };
  const endRow = () => {
    endCell();
    if (cells.some((value) => value.trim() !== "")) rows.push({ line: rowLine, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const newline = char === "\n" || char === "\r";
    if (char === "\r" && text[i + 1] === "\n") i += 1;
    if (state === "quoted") {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else state = "closed";
      } else {
        cell += newline ? "\n" : char;
        if (newline) line += 1;
      }
    } else if (newline) {
      endRow();
      line += 1;
      rowLine = line;
    } else if (char === delimiter) endCell();
    else if (char === '"') {
      if (state !== "start") return { errorLine: line };
      state = "quoted";
    } else if (state === "closed") {
      if (char.trim() !== "") return { errorLine: line };
    } else {
      cell += char;
      state = "plain";
    }
  }
  if (state === "quoted") return { errorLine: rowLine };
  if (cell !== "" || cells.length > 0) endRow();
  return { rows };
}

const TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** An ISO date and time as UTC. Without a time zone it is this device's local time, as in the Analysis form. */
export function readDateTime(text: string): { iso: string; local: boolean } | null {
  const match = TIME.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((index) => Number(match[index] ?? 0));
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const ms = Number((match[7] ?? "").slice(0, 3).padEnd(3, "0"));
  const zone = match[8];
  if (!zone) return { iso: new Date(year, month - 1, day, hour, minute, second, ms).toISOString(), local: true };
  let offset = 0;
  if (zone.toUpperCase() !== "Z") {
    const hours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(-2));
    if (hours > 14 || minutes > 59) return null;
    offset = (zone[0] === "-" ? -1 : 1) * (hours * 60 + minutes);
  }
  return { iso: new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms) - offset * 60_000).toISOString(), local: false };
}

/** Only the spelling of values LayerNet already knows is tidied; anything else is kept as written. */
const KNOWN_VALUES = ["Purchase", "Refund", "Withdrawal", "Transfer", "Web", "POS", "Mobile"];
const tidy = (value: string) => KNOWN_VALUES.find((known) => known.toLowerCase() === value.toLowerCase()) ?? value;

const columnName = (header: string) => header.trim().toLowerCase().replace(/[\s-]+/g, "_");

function readRow(value: (column: Column) => string): { record: UploadRecord; messages: string[]; localTime: boolean } {
  const messages: string[] = [];
  const text = (column: Column, label: string, max: number, required = false) => {
    const found = value(column);
    if (required && !found) messages.push(`${label} is missing.`);
    else if (found.length > max) messages.push(`${label} is longer than ${max} characters.`);
    return found;
  };
  const sourceTransactionId = text("transaction_id", "Transaction ID", 128, true);
  const accountRef = text("account_id", "Account ID", 256);
  const type = tidy(text("type", "Type", 40, true));
  const channel = tidy(text("channel", "Channel", 40));
  const location = text("location", "Location", 200);
  const deviceRef = text("device_id", "Device ID", 256);

  const time = value("date_time");
  const parsedTime = readDateTime(time);
  if (!time) messages.push("Date and time is missing.");
  else if (!parsedTime) messages.push("Date and time must look like 2026-01-15T09:30:00Z or 2026-01-15 09:30.");

  const amountText = value("amount");
  const amount = Number(amountText);
  if (!amountText) messages.push("Amount is missing.");
  else if (!/^\d{1,15}(\.\d{1,4})?$/.test(amountText) || amount <= 0) {
    messages.push("Amount must be a plain number above 0, such as 1250.50 (no commas or currency signs, up to 4 decimals).");
  }

  const currency = value("currency").toUpperCase();
  if (!currency) messages.push("Currency is missing. It is never assumed.");
  else if (!/^[A-Z]{3}$/.test(currency)) messages.push("Currency must be a 3-letter code such as USD or PKR.");

  return {
    messages,
    localTime: parsedTime?.local ?? false,
    record: {
      sourceTransactionId, eventTime: parsedTime?.iso ?? "", amount, currency, type,
      ...(accountRef ? { accountRef } : {}),
      ...(channel ? { channel } : {}),
      ...(location ? { location } : {}),
      ...(deviceRef ? { deviceRef } : {}),
    },
  };
}

export function readTransactionCsv(input: string): CsvResult {
  const text = input.replace(/^\uFEFF/, "");
  if (text.includes("\u0000") || text.includes("\uFFFD")) {
    return { ok: false, error: "This does not look like a UTF-8 CSV file. In Excel, save it as “CSV UTF-8”." };
  }
  // Excel writes semicolons in some regions; the header row shows which separator the file uses.
  const header = text.split(/\r|\n/, 1)[0];
  const delimiter = !header.includes(",") && header.includes(";") ? ";" : ",";
  const parsed = parseCsv(text, delimiter);
  if ("errorLine" in parsed) return { ok: false, error: `Line ${parsed.errorLine} has a quotation mark that is not closed or is in the wrong place.` };
  if (parsed.rows.length === 0) return { ok: false, error: "The file is empty." };

  const [headerRow, ...body] = parsed.rows;
  const names = headerRow.cells.map(columnName);
  const missing = REQUIRED_COLUMNS.filter((column) => !names.includes(column));
  if (missing.length > 0) return { ok: false, error: `The first row must name the columns. Missing: ${missing.join(", ")}.` };
  const repeated = COLUMNS.find((column) => names.indexOf(column) !== names.lastIndexOf(column));
  if (repeated) return { ok: false, error: `The column ${repeated} appears more than once.` };
  if (body.length === 0) return { ok: false, error: "The file has column names but no transactions." };
  if (body.length > MAX_CSV_ROWS) {
    return { ok: false, error: `The file has ${body.length} transactions. Upload at most ${MAX_CSV_ROWS} at a time.` };
  }

  const rows: CsvRow[] = [];
  const problems: CsvProblem[] = [];
  const firstLine = new Map<string, number>();
  let localTimeRows = 0;
  for (const { line, cells } of body) {
    const row = readRow((column) => (cells[names.indexOf(column)] ?? "").trim());
    const id = row.record.sourceTransactionId;
    if (cells.length > names.length) row.messages.push("The row has more values than there are columns.");
    const earlier = id ? firstLine.get(id) : undefined;
    if (earlier !== undefined) row.messages.push(`Transaction ID repeats line ${earlier}.`);
    else if (id) firstLine.set(id, line);
    if (row.messages.length > 0) {
      problems.push({ line, sourceTransactionId: id.slice(0, 128) || null, messages: row.messages });
      continue;
    }
    if (row.localTime) localTimeRows += 1;
    rows.push({ line, record: row.record });
  }
  rows.sort((a, b) => Date.parse(a.record.eventTime) - Date.parse(b.record.eventTime) || a.line - b.line);
  return { ok: true, rows, problems, ignoredColumns: headerRow.cells.map((cell) => cell.trim()).filter((_, index) => !COLUMNS.includes(names[index])), localTimeRows };
}

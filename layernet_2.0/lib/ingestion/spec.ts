/**
 * The bulk-ingestion file contract, shared by the upload page (help text,
 * templates, client-side pre-checks) and the server (the authority).
 *
 * The fields are exactly the single-transaction input contract
 * (lib/validation/transaction.ts): nothing is renamed, added or dropped.
 */
import { CHANNELS, TRANSACTION_TYPES } from "@/lib/validation/transaction";

/** Vercel functions accept request bodies up to 4.5 MB; 4 MB leaves headroom. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_BATCH_ROWS = 10_000;

export type FieldSpec = {
  name: string;
  required: boolean;
  description: string;
  example: string;
};

export const INGESTION_FIELDS: readonly FieldSpec[] = [
  {
    name: "sourceTransactionId",
    required: true,
    description: "Your unique ID for the transaction (1–128 letters, numbers, dots, dashes, colons or underscores). An ID that is already saved is reported as a duplicate, never overwritten.",
    example: "TX-20261201-0001",
  },
  {
    name: "eventTime",
    required: true,
    description: "When the transaction happened: ISO 8601 date-time with a time-zone offset, year 2000 or later, not in the future. Stored as UTC.",
    example: "2026-12-01T09:30:00+05:00",
  },
  {
    name: "amount",
    required: true,
    description: "Positive number with at most 4 decimal places, no thousands separators. Stored in its own currency; no conversion is applied.",
    example: "2500.50",
  },
  {
    name: "currency",
    required: true,
    description: "3-letter ISO 4217 code in capitals.",
    example: "PKR",
  },
  { name: "type", required: true, description: `One of: ${TRANSACTION_TYPES.join(", ")}.`, example: "Purchase" },
  { name: "channel", required: true, description: `One of: ${CHANNELS.join(", ")}.`, example: "Web" },
  { name: "location", required: true, description: "2–200 characters, e.g. a city and country.", example: "Lahore, PK" },
  {
    name: "accountRef",
    required: false,
    description: "Account ID (up to 256 characters). Pseudonymised with a keyed hash before storage; the raw value is never stored.",
    example: "ACC-1001",
  },
  {
    name: "deviceRef",
    required: false,
    description: "Device ID (up to 256 characters). Pseudonymised like the account ID.",
    example: "DEV-77",
  },
];

export const FIELD_NAMES = INGESTION_FIELDS.map((field) => field.name);
export const REQUIRED_FIELD_NAMES = INGESTION_FIELDS.filter((field) => field.required).map((field) => field.name);

/**
 * Columns/keys that look like model or rules output. They are refused with an
 * explicit reason: LayerNet always calculates the score on the server.
 */
export const SERVER_CALCULATED_FIELDS = ["score", "riskScore", "risk", "riskLevel", "decision", "recommendation", "assessment"];

/** Header-only CSV template (no example rows, so nothing can be imported by mistake). */
export const CSV_TEMPLATE = `${FIELD_NAMES.join(",")}\r\n`;

/** Empty JSON template; the field list is documented on the upload page. */
export const JSON_TEMPLATE = `${JSON.stringify({ transactions: [] }, null, 2)}\n`;

export type UploadFormat = "csv" | "json";

/** Decides the format from the file name (preferred) or the declared content type. */
export function detectFormat(fileName: string | null, contentType: string | null): UploadFormat | null {
  const name = (fileName ?? "").toLowerCase();
  if (name.endsWith(".csv")) return "csv";
  if (name.endsWith(".json")) return "json";
  const type = (contentType ?? "").split(";", 1)[0].trim().toLowerCase();
  if (type === "text/csv") return "csv";
  if (type === "application/json") return "json";
  return null;
}

import { z } from "zod";

/**
 * The transaction input contract, shared by the browser form (immediate
 * feedback) and the API (the authority). Adapted from the main project's
 * TransactionInputSchema in lib/server/transactions/ingest.ts; the FYP-I form
 * additionally requires a location, as the main project's form does.
 *
 * Scores, decisions and provenance are never accepted from the client.
 */
export const TRANSACTION_TYPES = ["Purchase", "Refund", "Withdrawal"] as const;
export const CHANNELS = ["Web", "Mobile", "POS"] as const;

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .optional()
    .transform((value) => (value ? value : null));

export const TransactionInputSchema = z
  .object({
    sourceTransactionId: z
      .string({ error: "Transaction ID is required." })
      .trim()
      .min(1, "Transaction ID is required.")
      .max(128, "Transaction ID must be at most 128 characters.")
      .regex(/^[A-Za-z0-9._:\-]+$/, "Use letters, numbers, dots, dashes, colons or underscores only."),
    /** Any ISO 8601 date-time with an explicit offset; stored as UTC. */
    eventTime: z
      .string({ error: "Timestamp is required." })
      .refine((value) => z.iso.datetime({ offset: true }).safeParse(value).success, "Enter a valid date and time.")
      // Range checks apply only to a parseable value, so an invalid date reports one clear reason.
      .refine((value) => Number.isNaN(Date.parse(value)) || Date.parse(value) <= Date.now() + 5 * 60 * 1000, "The timestamp cannot be in the future.")
      .refine((value) => Number.isNaN(Date.parse(value)) || Date.parse(value) >= Date.parse("2000-01-01T00:00:00Z"), "The timestamp must be in the year 2000 or later.")
      .transform((value) => new Date(value).toISOString()),
    amount: z
      .number({ error: (issue) => (issue.input === undefined ? "Amount is required." : "Amount must be a number.") })
      .finite("Amount must be a finite number.")
      .positive("Amount must be greater than 0.")
      .lt(1e16, "Amount is too large to store exactly.")
      .refine((value) => Number(value.toFixed(4)) === value, "Amount can have at most 4 decimal places."),
    /** No FX conversion is applied; the amount is stored and shown in this currency. */
    currency: z.string({ error: "Currency is required." }).regex(/^[A-Z]{3}$/, "Use a 3-letter ISO 4217 code such as PKR or USD."),
    type: z.enum(TRANSACTION_TYPES, { error: "Choose Purchase, Refund or Withdrawal." }),
    channel: z.enum(CHANNELS, { error: "Choose Web, Mobile or POS." }),
    location: z
      .string({ error: "Location is required." })
      .trim()
      .min(2, "Location is required (for example: Lahore, PK).")
      .max(200, "Location must be at most 200 characters."),
    accountRef: optionalText(256, "Account ID"),
    deviceRef: optionalText(256, "Device ID"),
  })
  .strict();

export type TransactionInput = z.input<typeof TransactionInputSchema>;
export type ValidTransactionInput = z.output<typeof TransactionInputSchema>;

export { fieldErrors } from "./fieldErrors";

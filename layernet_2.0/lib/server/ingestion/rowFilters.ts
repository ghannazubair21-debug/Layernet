import { isUuid } from "@/lib/server/http/responses";
import { pseudonymize, usablePseudonymKey } from "@/lib/server/transactions/ingest";
import { TRANSACTION_TYPES } from "@/lib/validation/transaction";
import { ROW_STATUSES, type RowQuery, type RowStatus } from "./batches";

const RISKS = ["High", "Medium", "Low"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses row filters from a query string. The account filter takes the raw
 * account ID typed by the analyst and pseudonymises it on the server, so the
 * raw value is compared only as a keyed hash and never stored.
 */
export function parseRowFilters(params: URLSearchParams): { ok: true; query: RowQuery } | { ok: false; error: string } {
  const query: RowQuery = {};
  const batchId = params.get("batchId")?.trim();
  if (batchId) {
    if (!isUuid(batchId)) return { ok: false, error: "batchId must be a batch ID (UUID)." };
    query.batchId = batchId;
  }
  const status = params.get("status")?.trim();
  if (status) {
    const statuses = status.split(",").map((value) => value.trim());
    if (!statuses.every((value) => (ROW_STATUSES as readonly string[]).includes(value))) {
      return { ok: false, error: `status must be one or more of: ${ROW_STATUSES.join(", ")}.` };
    }
    query.statuses = statuses as RowStatus[];
  }
  const risk = params.get("risk")?.trim();
  if (risk) {
    if (!(RISKS as readonly string[]).includes(risk)) return { ok: false, error: "risk must be High, Medium or Low." };
    query.risk = risk as RowQuery["risk"];
  }
  const type = params.get("type")?.trim();
  if (type) {
    if (!(TRANSACTION_TYPES as readonly string[]).includes(type)) return { ok: false, error: `type must be one of: ${TRANSACTION_TYPES.join(", ")}.` };
    query.type = type;
  }
  const account = params.get("account")?.trim();
  if (account) {
    if (account.length > 256) return { ok: false, error: "account must be at most 256 characters." };
    const key = usablePseudonymKey();
    if (!key) return { ok: false, error: "Filtering by account needs pseudonymisation to be configured on this server." };
    query.accountRef = pseudonymize("account", account, key);
  }
  for (const [name, target] of [["from", "from"], ["to", "to"]] as const) {
    const value = params.get(name)?.trim();
    if (!value) continue;
    if (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return { ok: false, error: `${name} must be a date (YYYY-MM-DD).` };
    const start = new Date(`${value}T00:00:00Z`);
    // "to" is inclusive of the whole day.
    query[target] = (target === "to" ? new Date(start.getTime() + 86_400_000) : start).toISOString();
  }
  const sort = params.get("sort");
  if (sort) {
    if (sort !== "priority" && sort !== "row") return { ok: false, error: "sort must be priority or row." };
    query.sort = sort;
  }
  for (const name of ["limit", "offset"] as const) {
    const value = params.get(name);
    if (value === null) continue;
    const number = Number(value);
    const max = name === "limit" ? 200 : 1_000_000;
    if (!Number.isInteger(number) || number < (name === "limit" ? 1 : 0) || number > max) {
      return { ok: false, error: `${name} must be an integer from ${name === "limit" ? 1 : 0} to ${max}.` };
    }
    query[name] = number;
  }
  return { ok: true, query };
}

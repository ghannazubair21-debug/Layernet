import { AssessmentViewSchema, RISK_FOR_DECISION, STATUS_FOR_DECISION, legacyLocalAssessment } from "./assessmentView";
import { isCurrencyCode } from "./currency";
import type { Transaction, TransactionDecision, TransactionRepository } from "./types";

export const STORAGE_KEY = "layernet-transactions";
export const TRANSACTIONS_UPDATED_EVENT = "layernet-transactions-updated";

export class TransactionStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransactionStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates one stored record; null when it does not match the local history shape. Pure, so the server reuses it for imports. */
export function decodeTransaction(value: unknown): Transaction | null {
  if (!isRecord(value)) return null;

  // Migrate the previous { id, device } shape without losing stored history.
  const transactionId = typeof value.transactionId === "string" ? value.transactionId : value.id;
  const channel = typeof value.channel === "string" ? value.channel : value.device;
  if (
    typeof transactionId !== "string" ||
    typeof value.amount !== "number" || !Number.isFinite(value.amount) || value.amount < 0 ||
    typeof value.type !== "string" ||
    typeof value.timestamp !== "string" || !Number.isFinite(Date.parse(value.timestamp))
  ) return null;

  const base = { transactionId, amount: value.amount, type: value.type, timestamp: new Date(value.timestamp).toISOString() };
  let transaction: Transaction;
  if ("assessment" in value) {
    // Current shape: the stored assessment view (or null when the model could not score it).
    if (value.assessment === null) {
      const reasons = isRecord(value.unavailable) && Array.isArray(value.unavailable.reasons)
        ? value.unavailable.reasons.filter((reason): reason is string => typeof reason === "string")
        : [];
      const modelVersion = isRecord(value.unavailable) && typeof value.unavailable.modelVersion === "string" ? value.unavailable.modelVersion : null;
      transaction = { ...base, assessment: null, unavailable: { modelVersion, reasons }, risk: null, status: "Unscored" };
    } else {
      const parsed = AssessmentViewSchema.safeParse(value.assessment);
      if (!parsed.success) return null;
      transaction = { ...base, assessment: parsed.data, risk: RISK_FOR_DECISION[parsed.data.decision], status: STATUS_FOR_DECISION[parsed.data.decision] };
    }
  } else {
    // Shape saved by the former rules baseline: keep its score, shown as a historical rules score.
    const validRisk = value.risk === "Low" || value.risk === "Medium" || value.risk === "High";
    const decision = ({ Cleared: "Clear", Reviewed: "Review", Flagged: "Block" } as const)[String(value.status) as "Cleared"];
    if (typeof value.riskScore !== "number" || !Number.isFinite(value.riskScore) || !validRisk || decision === undefined) return null;
    const legacyDecision: TransactionDecision = decision;
    transaction = { ...base, assessment: legacyLocalAssessment(value.riskScore, legacyDecision), risk: RISK_FOR_DECISION[legacyDecision], status: STATUS_FOR_DECISION[legacyDecision] };
  }

  // Keep a recorded, well-formed currency; legacy or malformed values decode as unknown (field absent).
  if (isCurrencyCode(value.currency)) transaction.currency = value.currency;
  if (typeof value.accountId === "string" && value.accountId.trim()) transaction.accountId = value.accountId.trim();
  if (typeof value.location === "string") transaction.location = value.location;
  if (typeof channel === "string" && channel) transaction.channel = channel;
  if (typeof value.deviceId === "string" && value.deviceId) transaction.deviceId = value.deviceId;
  if (isRecord(value.deviceInfo)) {
    transaction.deviceInfo = {
      ...(typeof value.deviceInfo.id === "string" ? { id: value.deviceInfo.id } : {}),
      ...(typeof value.deviceInfo.type === "string" ? { type: value.deviceInfo.type } : {}),
      ...(typeof value.deviceInfo.operatingSystem === "string" ? { operatingSystem: value.deviceInfo.operatingSystem } : {}),
      ...(typeof value.deviceInfo.browser === "string" ? { browser: value.deviceInfo.browser } : {}),
    };
  }

  if (isRecord(value.velocity) && typeof value.velocity.asOf === "string" && Number.isFinite(Date.parse(value.velocity.asOf))) {
    const velocity: NonNullable<Transaction["velocity"]> = { asOf: new Date(value.velocity.asOf).toISOString() };
    if (typeof value.velocity.transactionsLastHour === "number" && Number.isFinite(value.velocity.transactionsLastHour) && value.velocity.transactionsLastHour >= 0) velocity.transactionsLastHour = value.velocity.transactionsLastHour;
    if (typeof value.velocity.transactionsLast24Hours === "number" && Number.isFinite(value.velocity.transactionsLast24Hours) && value.velocity.transactionsLast24Hours >= 0) velocity.transactionsLast24Hours = value.velocity.transactionsLast24Hours;
    if (typeof value.velocity.amountLast24Hours === "number" && Number.isFinite(value.velocity.amountLast24Hours) && value.velocity.amountLast24Hours >= 0) velocity.amountLast24Hours = value.velocity.amountLast24Hours;
    transaction.velocity = velocity;
  }

  return transaction;
}

function readTransactions(): Transaction[] {
  if (typeof window === "undefined") return [];

  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    throw new TransactionStorageError("Saved transaction history could not be read from this browser.");
  }
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new TransactionStorageError("Saved transaction history is unreadable. Existing data was left unchanged.");
  }
  if (!Array.isArray(parsed)) {
    throw new TransactionStorageError("Saved transaction history has an unsupported format. Existing data was left unchanged.");
  }

  const decoded = parsed.map(decodeTransaction);
  if (decoded.some((transaction) => transaction === null)) {
    throw new TransactionStorageError("Saved transaction history contains unreadable records. Existing data was left unchanged.");
  }
  return decoded as Transaction[];
}

function emitUpdate() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATED_EVENT));
}

/** Browser adapter. The repository interface keeps callers independent of this storage choice. */
export class LocalStorageTransactionRepository implements TransactionRepository {
  async list(): Promise<Transaction[]> {
    return readTransactions();
  }

  async save(transaction: Transaction): Promise<void> {
    if (typeof window === "undefined") return;
    const transactions = readTransactions();
    const index = transactions.findIndex((item) => item.transactionId === transaction.transactionId);
    if (index >= 0) transactions[index] = transaction;
    else transactions.push(transaction);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    emitUpdate();
  }

  async clear(): Promise<void> {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(STORAGE_KEY);
    emitUpdate();
  }
}

export type LocalHistorySnapshot =
  | { status: "empty" }
  | { status: "unreadable"; message: string }
  | { status: "ok"; records: Transaction[]; unreadableRecords: number };

/**
 * Reads this browser's history for an explicit import, record by record: a
 * damaged record is counted and left out instead of hiding the readable ones.
 * Read-only; the stored copy is never changed here.
 */
export function readLocalHistoryForImport(): LocalHistorySnapshot {
  if (typeof window === "undefined") return { status: "empty" };
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return { status: "unreadable", message: "This browser's saved history could not be read." };
  }
  if (raw === null) return { status: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: "unreadable", message: "This browser's saved history is not valid JSON, so nothing can be imported from it." };
  }
  if (!Array.isArray(parsed)) return { status: "unreadable", message: "This browser's saved history has an unsupported format." };
  if (parsed.length === 0) return { status: "empty" };
  const records = parsed.map(decodeTransaction).filter((record): record is Transaction => record !== null);
  return { status: "ok", records, unreadableRecords: parsed.length - records.length };
}

// Kept as a small compatibility seam for older callers; new application flows use the service.
export function getStoredTransactions(): Transaction[] {
  return readTransactions();
}

export function saveTransaction(transaction: Transaction): void {
  void new LocalStorageTransactionRepository().save(transaction);
}

export function clearStoredTransactions(): void {
  void new LocalStorageTransactionRepository().clear();
}

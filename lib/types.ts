import type { AssessmentView, ModelUnavailable } from "./assessmentView";

export type RiskLevel = "Low" | "Medium" | "High";
export type TransactionDecision = "Clear" | "Review" | "Block";

export type DeviceInformation = {
  id?: string;
  type?: string;
  operatingSystem?: string;
  browser?: string;
};

/** Source transaction facts. Account and device identifiers are optional because current inputs may not provide them. */
export type TransactionRecord = {
  transactionId: string;
  accountId?: string;
  timestamp: string;
  amount: number;
  /**
   * ISO 4217 code of `amount`, stored with it. Absent only on legacy records saved before currency was
   * captured; the UI shows those as UNKNOWN and never assumes a currency. No FX conversion is performed.
   */
  currency?: string;
  type: string;
  location?: string;
  channel?: string;
  deviceId?: string;
  deviceInfo?: DeviceInformation;
  /** Optional upstream velocity snapshot; asOf must be strictly earlier than timestamp. */
  velocity?: {
    asOf: string;
    transactionsLastHour?: number;
    transactionsLast24Hours?: number;
    amountLast24Hours?: number;
  };
};

/** Outcome of recording one transaction, as the pages show it. */
export type TransactionStatus = "Cleared" | "Flagged" | "Reviewed" | "Unscored";

/**
 * UI/history projection. Risk and workflow fields are kept separate from TransactionRecord input features.
 * `assessment` is the latest primary assessment (a model score, or a historical rules score shown as recorded);
 * null when the model could not score the transaction, with the reasons in `unavailable` when known.
 */
export type Transaction = TransactionRecord & {
  /** The workspace record's id (server mode only). Cases link transactions by this id, not by transactionId. */
  recordId?: string;
  assessment: AssessmentView | null;
  unavailable?: ModelUnavailable;
  risk: RiskLevel | null;
  status: TransactionStatus;
};

/** What the analysis page shows after recording one transaction. */
export type RecordedAnalysis = {
  transactionId: string;
  assessment: AssessmentView | null;
  unavailable: ModelUnavailable | null;
};

export interface TransactionRepository {
  list(): Promise<Transaction[]>;
  save(transaction: Transaction): Promise<void>;
  clear(): Promise<void>;
}

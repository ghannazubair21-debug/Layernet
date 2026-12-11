/**
 * Browser client for the workspace records APIs (app/api/transactions,
 * app/api/imports/legacy, and app/api/cases through requestRecordsJson). Only
 * plain fetch calls: the session cookie authenticates, the selected workspace
 * travels in a header, the server authorizes, scores and pseudonymizes.
 */
import type { RiskAssessment, TransactionFact } from "@/lib/domain/contracts";
import { RISK_FOR_DECISION, STATUS_FOR_DECISION, toAssessmentView, type ModelUnavailable } from "@/lib/assessmentView";
import type { RecordedAnalysis, Transaction, TransactionRecord } from "@/lib/types";
import { WORKSPACE_NOT_FOUND, dropUnavailableWorkspace, workspaceHeaders } from "./workspaceSelection";

export class RecordsApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RecordsApiError";
  }
}

/** The transaction id is already recorded in this workspace; nothing was changed. */
export class DuplicateTransactionError extends RecordsApiError {
  constructor(message: string) {
    super(409, message);
    this.name = "DuplicateTransactionError";
  }
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: "Your session has ended. Sign in again to continue.",
  403: "Your role in this workspace does not allow this action.",
  429: "Too many requests. Wait a moment and try again.",
  503: "Saved records are unavailable right now. Try again shortly.",
};

async function failure(response: Response): Promise<RecordsApiError> {
  let message = FALLBACK_MESSAGES[response.status] ?? "The request could not be completed. Try again shortly.";
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) message = body.error;
  } catch {
    // Keep the fallback; never surface raw response text.
  }
  if (response.status === 404 && message === WORKSPACE_NOT_FOUND && dropUnavailableWorkspace()) {
    message = "The selected workspace is no longer available to you. Reload the page to continue in your default workspace.";
  }
  return response.status === 409 ? new DuplicateTransactionError(message) : new RecordsApiError(response.status, message);
}

/** Clerk refreshes its short-lived session token in the background; give it this long before treating a 401 as signed out. */
export const SESSION_REFRESH_WAIT_MS = 1200;

/** Adds the selected workspace's header; the request is unchanged when the default workspace is in use. */
function scopedToWorkspace(init: RequestInit | undefined): RequestInit | undefined {
  const scope = workspaceHeaders();
  if (Object.keys(scope).length === 0) return init;
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(scope)) headers.set(name, value);
  return { ...init, headers };
}

/**
 * fetch in the selected workspace, with one retry on 401. A page opened after
 * the session token expired can race the token refresh; a genuine sign-out
 * still fails on the retry. A 401 means the request was not run, so repeating
 * it cannot double-write.
 */
async function fetchWithSessionRetry(input: string, init?: RequestInit): Promise<Response> {
  const scoped = scopedToWorkspace(init);
  const response = await fetch(input, scoped);
  if (response.status !== 401) return response;
  await new Promise((resolve) => setTimeout(resolve, SESSION_REFRESH_WAIT_MS));
  return fetch(input, scoped);
}

/** JSON request to a records API: one 401 retry, safe error messages, parsed body on success. */
export async function requestRecordsJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithSessionRetry(input, { cache: "no-store", ...init });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

export interface ServerTransactionItem {
  fact: TransactionFact;
  latestPrimaryAssessment: RiskAssessment | null;
  /** Present when there is no primary assessment: why the model did not score it. */
  modelStatus?: { status: "unavailable" } & ModelUnavailable;
}

/**
 * The history view of one stored transaction. Account and device appear as
 * their pseudonyms (`hmac1:…`); risk and status follow the stored decision,
 * so a legacy import shows exactly the score and decision it was saved with.
 * A fact the model could not score is listed as "Unscored", with the reasons.
 */
export function toUiTransaction(item: ServerTransactionItem): Transaction {
  const { fact, latestPrimaryAssessment: assessment } = item;
  const base = {
    recordId: fact.id,
    transactionId: fact.sourceTransactionId,
    timestamp: fact.eventTime,
    amount: fact.amount,
    type: fact.type,
    ...(fact.currency ? { currency: fact.currency } : {}),
    ...(fact.accountRef ? { accountId: fact.accountRef } : {}),
    ...(fact.location ? { location: fact.location } : {}),
    ...(fact.channel ? { channel: fact.channel } : {}),
    ...(fact.deviceRef ? { deviceId: fact.deviceRef } : {}),
  };
  if (!assessment) {
    return {
      ...base,
      assessment: null,
      unavailable: { modelVersion: item.modelStatus?.modelVersion ?? null, reasons: item.modelStatus?.reasons ?? [] },
      risk: null,
      status: "Unscored",
    };
  }
  return { ...base, assessment: toAssessmentView(assessment), risk: RISK_FOR_DECISION[assessment.decision], status: STATUS_FOR_DECISION[assessment.decision] };
}

export const SERVER_LIST_LIMIT = 500;

let inFlightList: Promise<Transaction[]> | null = null;

/** Most recent workspace transactions. Concurrent callers (shell + page) share one request. */
export function fetchServerTransactions(): Promise<Transaction[]> {
  inFlightList ??= (async () => {
    try {
      const response = await fetchWithSessionRetry(`/api/transactions?limit=${SERVER_LIST_LIMIT}`, { cache: "no-store" });
      if (!response.ok) throw await failure(response);
      const body = (await response.json()) as { items: ServerTransactionItem[] };
      return body.items.map(toUiTransaction);
    } finally {
      inFlightList = null;
    }
  })();
  return inFlightList;
}

export interface RecordedTransaction {
  analysis: RecordedAnalysis;
  notices: string[];
}

/** Records one transaction; the server validates, pseudonymizes, scores and stores it. */
export async function recordTransaction(record: TransactionRecord): Promise<RecordedTransaction> {
  const response = await fetchWithSessionRetry("/api/transactions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      sourceTransactionId: record.transactionId,
      eventTime: record.timestamp,
      amount: record.amount,
      currency: record.currency,
      type: record.type,
      ...(record.channel ? { channel: record.channel } : {}),
      ...(record.location ? { location: record.location } : {}),
      ...(record.accountId ? { accountRef: record.accountId } : {}),
      ...(record.deviceId ? { deviceRef: record.deviceId } : {}),
    }),
  });
  if (!response.ok) throw await failure(response);
  const body = (await response.json()) as {
    fact: TransactionFact;
    assessment: RiskAssessment | null;
    model: { status: "scored"; modelVersion: string } | ({ status: "unavailable" } & ModelUnavailable);
    notices?: string[];
  };
  return {
    analysis: {
      transactionId: body.fact.sourceTransactionId,
      assessment: body.assessment ? toAssessmentView(body.assessment) : null,
      unavailable: body.model.status === "unavailable" ? { modelVersion: body.model.modelVersion, reasons: body.model.reasons } : null,
    },
    notices: body.notices ?? [],
  };
}

export interface ImportBatchOutcome {
  importBatchId: string;
  received: number;
  imported: number;
  duplicates: string[];
  rejected: Array<{ index: number; sourceTransactionId: string | null; reason: string }>;
  referencesDropped: number;
  modelScored: number;
  modelUnavailable: Array<{ reason: string; count: number }>;
}

export const IMPORT_BATCH_SIZE = 200;

/** Sends one confirmed batch of local records (at most IMPORT_BATCH_SIZE). */
export async function importLegacyBatch(records: readonly unknown[]): Promise<ImportBatchOutcome> {
  const response = await fetchWithSessionRetry("/api/imports/legacy", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ records }),
  });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as ImportBatchOutcome;
}

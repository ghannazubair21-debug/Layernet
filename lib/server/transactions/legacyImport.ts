/**
 * Server side of the explicit, user-confirmed import of browser-local history
 * (DATA_CONTRACT_v1 §6.4). One request is one import batch:
 *
 * - every record is validated against the local history shape, then mapped by
 *   the contract mapper (mapLegacyLocalRecord): legacy scores keep their
 *   honest "unrecorded-legacy" provenance and are never re-labelled as new;
 * - account and device references are pseudonymized before mapping (D4); the
 *   raw values are never stored, and without a key they are dropped;
 * - a source id that already exists in the workspace (or earlier in the same
 *   batch) is skipped and reported, never merged or overwritten;
 * - the facts, their assessments and one `data.imported` audit event with the
 *   counts are written in one database transaction: all of it or none of it.
 */
import { randomUUID } from "node:crypto";
import { mapLegacyLocalRecord } from "@/lib/domain/legacyImport";
import { decodeTransaction } from "@/lib/transactionStorage";
import type { Transaction } from "@/lib/types";
import type { Database } from "@/lib/server/db/database";
import {
  appendAuditEvent,
  appendRiskAssessment,
  assertStorableAmount,
  insertTransactionFact,
  UnstorableAmountError,
} from "@/lib/server/db/repository";
import { MIN_PSEUDONYM_KEY_LENGTH, pseudonymize } from "./ingest";

export const MAX_IMPORT_RECORDS = 200;

export interface LegacyImportOutcome {
  importBatchId: string;
  received: number;
  imported: number;
  /** Source ids skipped because they already exist in the workspace. */
  duplicates: string[];
  /** Records not imported, with the reason. `index` is the position in the request. */
  rejected: Array<{ index: number; sourceTransactionId: string | null; reason: string }>;
  /** Account/device references dropped because no pseudonymization key is configured. */
  referencesDropped: number;
}

export class ImportRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportRequestError";
  }
}

function sourceIdOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = (value as Record<string, unknown>).transactionId ?? (value as Record<string, unknown>).id;
  return typeof candidate === "string" ? candidate.slice(0, 128) : null;
}

/** Replaces account and device identifiers with pseudonyms (or removes them). */
function pseudonymizeRecord(record: Transaction, key: string | null): { record: Transaction; dropped: number } {
  const { accountId, deviceId, deviceInfo, ...rest } = record;
  const rawDevice = deviceId ?? deviceInfo?.id;
  let dropped = 0;
  const next: Transaction = { ...rest };
  if (accountId) {
    if (key) next.accountId = pseudonymize("account", accountId, key);
    else dropped += 1;
  }
  if (rawDevice) {
    if (key) next.deviceId = pseudonymize("device", rawDevice, key);
    else dropped += 1;
  }
  return { record: next, dropped };
}

export async function importLegacyRecords(
  db: Database,
  context: { workspaceId: string; userId: string },
  records: unknown,
  options: { pseudonymKey?: string; now?: Date } = {},
): Promise<LegacyImportOutcome> {
  if (!Array.isArray(records) || records.length === 0) throw new ImportRequestError("records must be a non-empty array.");
  if (records.length > MAX_IMPORT_RECORDS) throw new ImportRequestError(`Send at most ${MAX_IMPORT_RECORDS} records per request.`);

  const configuredKey = options.pseudonymKey ?? process.env.LAYERNET_PSEUDONYM_KEY ?? "";
  const key = configuredKey.length >= MIN_PSEUDONYM_KEY_LENGTH ? configuredKey : null;
  const nowIso = (options.now ?? new Date()).toISOString();
  const importBatchId = randomUUID();
  const outcome: LegacyImportOutcome = {
    importBatchId, received: records.length, imported: 0, duplicates: [], rejected: [], referencesDropped: 0,
  };

  // Validate and map everything first; nothing is written for a rejected record.
  const mapped: Array<{ index: number; result: Extract<ReturnType<typeof mapLegacyLocalRecord>, { ok: true }> }> = [];
  records.forEach((value, index) => {
    const decoded = decodeTransaction(value);
    if (!decoded) {
      outcome.rejected.push({ index, sourceTransactionId: sourceIdOf(value), reason: "Not a readable LayerNet history record." });
      return;
    }
    try {
      assertStorableAmount(decoded.amount);
    } catch (error) {
      if (!(error instanceof UnstorableAmountError)) throw error;
      outcome.rejected.push({ index, sourceTransactionId: decoded.transactionId, reason: error.message });
      return;
    }
    const { record, dropped } = pseudonymizeRecord(decoded, key);
    const result = mapLegacyLocalRecord(record, {
      workspaceId: context.workspaceId,
      importedBy: context.userId,
      importBatchId,
      newId: randomUUID,
      now: () => nowIso,
    });
    if (!result.ok) {
      outcome.rejected.push({ index, sourceTransactionId: result.sourceTransactionId, reason: result.error });
      return;
    }
    outcome.referencesDropped += dropped;
    mapped.push({ index, result });
  });

  await db.transaction(async (tx) => {
    for (const { result } of mapped) {
      const inserted = await insertTransactionFact(tx, result.fact);
      if (inserted.status === "duplicate") {
        outcome.duplicates.push(result.fact.sourceTransactionId);
        continue;
      }
      await appendRiskAssessment(tx, { ...result.assessment, transactionId: inserted.fact.id });
      outcome.imported += 1;
    }
    await appendAuditEvent(tx, {
      workspaceId: context.workspaceId,
      actorUserId: context.userId,
      action: "data.imported",
      targetType: "import_batch",
      targetId: importBatchId,
      details: {
        source: "browser-local-history",
        received: outcome.received,
        imported: outcome.imported,
        duplicates: outcome.duplicates.length,
        rejected: outcome.rejected.length,
        referencesDropped: outcome.referencesDropped,
      },
    });
  });
  return outcome;
}

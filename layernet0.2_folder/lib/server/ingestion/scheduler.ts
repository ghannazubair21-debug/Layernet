import "server-only";
import { after } from "next/server";
import { getDatabase } from "@/lib/server/db";
import { runBatch } from "./engine";

/**
 * Starts (or resumes) processing of a batch after the current response has
 * been sent, using next/server `after()`. The work runs within the platform's
 * function time limit; whatever is not finished is resumed by the next request
 * that looks at the batch (its lease will have expired). There is no separate
 * background worker.
 */
type Scheduler = (batchId: string) => void;

let override: Scheduler | null = null;

/** Test hook: replace the scheduler (e.g. record the ids, or run synchronously). */
export function setBatchSchedulerForTests(scheduler: Scheduler | null): void {
  override = scheduler;
}

export function scheduleBatchProcessing(batchId: string): void {
  if (override) {
    override(batchId);
    return;
  }
  after(async () => {
    try {
      await runBatch(await getDatabase(), batchId);
    } catch (error) {
      console.error(`[layernet:batch] processing run stopped (${error instanceof Error ? error.name : "unknown"}); it will resume on the next status request.`);
    }
  });
}

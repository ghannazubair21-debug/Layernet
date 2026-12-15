/**
 * Wording that depends on where records live (G6, G7 in MILESTONE_B_PLAN_v1 §5).
 * Signed in, records are saved in the workspace and lists show at most
 * SERVER_LIST_LIMIT of them; only the dev-only local mode keeps them in this browser.
 */
import type { RecordsMode } from "@/lib/records/RecordsMode";
import { SERVER_LIST_LIMIT } from "@/lib/records/serverRecords";

/** Where a new analysis is saved, as the end of a sentence ("… create a record in your workspace."). */
export function savedRecordPlace(mode: RecordsMode): string {
  return mode === "server" ? "in your workspace" : "in this browser";
}

/** Short label for the sidebar record counter. */
export function recordStoreLabel(mode: RecordsMode): string {
  return mode === "server" ? "Workspace" : "This browser";
}

/** True when a signed-in list reached the server's cap, so older records exist but are not listed (G6). */
export function isListCapped(mode: RecordsMode, count: number): boolean {
  return mode === "server" && count >= SERVER_LIST_LIMIT;
}

/** The count to show: "500+" once the cap is reached. */
export function recordCountText(mode: RecordsMode, count: number): string {
  return isListCapped(mode, count) ? `${SERVER_LIST_LIMIT}+` : String(count);
}

export const LIST_CAP_NOTICE = `Showing the ${SERVER_LIST_LIMIT} most recent records. Older records are kept in the workspace but are not listed or counted here.`;

/** D5 (MILESTONE_B_PLAN_v1 §2 item 1). */
export const DEMONSTRATION_DATA_NOTICE =
  "Demonstration system: enter only synthetic or demonstration data, never real customer data.";

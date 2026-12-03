import { cn } from "@/lib/utils";
import { DECISION_LABEL } from "@/lib/format";
import type { TransactionDecision } from "@/lib/types";

const STYLES: Record<TransactionDecision, string> = {
  Clear: "layernet-status--success",
  Review: "layernet-status--warning",
  Block: "layernet-status--danger",
};

/** The rules decision (Clear / Needs review / Block). */
export default function DecisionBadge({ decision, className }: { decision: TransactionDecision; className?: string }) {
  return <span className={cn("layernet-status !py-0.5 !text-xs", STYLES[decision], className)}>{DECISION_LABEL[decision]}</span>;
}

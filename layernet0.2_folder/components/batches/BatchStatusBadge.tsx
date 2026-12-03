import { cn } from "@/lib/utils";
import { BATCH_STATUS_LABEL, type BatchStatus } from "@/lib/client/batches";

const STYLES: Record<BatchStatus, string> = {
  awaiting_confirmation: "layernet-status--warning",
  queued: "layernet-status--neutral",
  processing: "layernet-status--neutral",
  completed: "layernet-status--success",
  partially_failed: "layernet-status--warning",
  failed: "layernet-status--danger",
  cancelled: "layernet-status--neutral",
};

export default function BatchStatusBadge({ status, className }: { status: BatchStatus; className?: string }) {
  return <span className={cn("layernet-status !py-0.5 !text-xs", STYLES[status], className)}>{BATCH_STATUS_LABEL[status]}</span>;
}

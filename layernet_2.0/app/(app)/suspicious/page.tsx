"use client";

import Link from "next/link";
import { Layers } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import RowsExplorer from "@/components/batches/RowsExplorer";
import { EMPTY_FILTERS } from "@/components/batches/RowFilters";

/** Cross-batch view of bulk-ingested transactions, highest server-calculated scores first. */
export default function SuspiciousPage() {
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Fraud analysis"
        title="Priority queue"
        subtitle="Bulk-ingested transactions from every batch, highest rules scores first, so Block and Needs-review records are reviewed before the rest."
        actions={
          <Link href="/batches" className="layernet-button px-4 py-2 text-sm">
            <Layers aria-hidden="true" className="size-4" /> Batches
          </Link>
        }
      />
      <Panel title="Transactions" subtitle="Filter by risk level, account, type, event date, batch or processing status." bodyClassName="p-0">
        <RowsExplorer
          endpoint="/api/batch-rows"
          initialFilters={{ ...EMPTY_FILTERS, status: "processed" }}
          showBatchFilter
          caption="Bulk-ingested transactions by priority"
          idPrefix="queue"
          emptyTitle="No matching transactions"
          emptySubtitle="Process a batch, or change or reset the filters."
        />
      </Panel>
      <ScopeNote>
        Scores are uncalibrated heuristic priorities from rules baseline v1.1 (Needs review at 60 and above, Block at 85 and above), not fraud probabilities.
        Transactions entered one at a time are listed under History.
      </ScopeNote>
    </section>
  );
}

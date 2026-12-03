import type { Metadata } from "next";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import { CLAIM_LIMITS, INTELLIGENCE_STATUS, PAYSIM_TRACK, ULB_TRACK, type MetricRow } from "@/lib/research/evidence";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "ML research" };

const f4 = (value: number) => value.toFixed(4);
const n = (value: number) => value.toLocaleString("en-US");

const TONES = {
  success: "layernet-status--success",
  info: "bg-[var(--info-tint)] text-[var(--info-text)] border-transparent",
  neutral: "bg-[var(--surface-strong)] text-[var(--muted-text)]",
} as const;

function MetricTable({ rows, caption }: { rows: readonly MetricRow[]; caption: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-[var(--border)]">
            {["Model", "Average Precision", "PR-AUC", "ROC-AUC", "Precision", "Recall", "F1", "TP / TN / FP / FN"].map((heading, index) => (
              <th key={heading} scope="col" className={cn("layernet-label px-3 py-2", index > 0 && index < 7 && "text-right")}>
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--border)]">
          {rows.map((row) => (
            <tr key={row.model}>
              <th scope="row" className="px-3 py-2 font-medium text-[var(--text)]">{row.model}</th>
              {[row.averagePrecision, row.prAuc, row.rocAuc, row.precision, row.recall, row.f1].map((value, index) => (
                <td key={index} className="ln-data px-3 py-2 text-right text-[var(--text)]">{f4(value)}</td>
              ))}
              <td className="ln-data whitespace-nowrap px-3 py-2 text-xs text-[var(--muted-text)]">{row.confusion.map(n).join(" / ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ResearchPage() {
  const seeds = PAYSIM_TRACK.seeds;
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Research"
        title="Initial ML pipeline & research experiments"
        subtitle="Recorded results of LayerNet's offline machine-learning research, kept separate from the live rules-based scoring."
      />
      <ScopeNote>
        All metrics below are transcribed exactly from the project&apos;s verified research records (values shown to 4 decimal
        places). No model was trained for this prototype, and none of these models scores transactions in this application.
      </ScopeNote>

      <Panel title="What scores transactions in this build" className="ln-enter">
        <ul className="grid gap-3 md:grid-cols-2">
          {INTELLIGENCE_STATUS.map((item) => (
            <li key={item.name} className="rounded-lg border border-[var(--border)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-[var(--text)]">{item.name}</p>
                <span className={cn("layernet-status !py-0.5 !text-[11px]", TONES[item.tone])}>{item.status}</span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--muted-text)]">{item.detail}</p>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title={ULB_TRACK.title} subtitle="Test partition results" className="ln-enter">
        <div className="mb-4 space-y-1 text-sm text-[var(--muted-text)]">
          <p>{ULB_TRACK.dataset}</p>
          <p>{ULB_TRACK.split}</p>
          <p>{ULB_TRACK.thresholdNote}</p>
        </div>
        <MetricTable rows={ULB_TRACK.test} caption="ULB test-partition metrics" />
        <p className="mt-3 text-xs text-[var(--muted-text)]">Source: {ULB_TRACK.source}</p>
      </Panel>

      <Panel title={PAYSIM_TRACK.title} subtitle="Test partition results (Phase 12, seed 42)" className="ln-enter">
        <div className="mb-4 space-y-1 text-sm text-[var(--muted-text)]">
          <p>{PAYSIM_TRACK.dataset}</p>
          <p>{PAYSIM_TRACK.split}</p>
        </div>
        <MetricTable rows={PAYSIM_TRACK.test} caption="PaySim test-partition metrics" />
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="rounded-lg bg-[var(--surface-strong)] p-3">
            <p className="layernet-label">Seed stability ({seeds.seedLabels.join(", ")})</p>
            <p className="ln-data mt-1 text-sm text-[var(--text)]">
              Test AP {seeds.testApMean} ± {seeds.testApSd}
              <br />
              Test ROC-AUC {seeds.testRocAucMean} ± {seeds.testRocAucSd}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--surface-strong)] p-3">
            <p className="layernet-label">vs history-enabled SGD</p>
            <p className="ln-data mt-1 text-sm text-[var(--text)]">
              Mean AP difference {seeds.differenceVsHistorySgdMean}
              <br />
              95% interval {seeds.differenceInterval}
            </p>
            <p className="mt-1 text-xs text-[var(--muted-text)]">Interval includes zero: difference not established.</p>
          </div>
          <div className="rounded-lg bg-[var(--surface-strong)] p-3">
            <p className="layernet-label">Ranking lift</p>
            <p className="ln-data mt-1 text-sm text-[var(--text)]">AP {seeds.liftOverPrevalence} the fraud prevalence</p>
            <p className="mt-1 text-xs text-[var(--muted-text)]">Synthetic data only.</p>
          </div>
        </div>
        <p className="mt-3 text-xs text-[var(--muted-text)]">
          Sources: {PAYSIM_TRACK.source}; {seeds.source}
        </p>
      </Panel>

      <Panel title="What these results do — and do not — show" className="ln-enter">
        <ul className="space-y-1.5">
          {CLAIM_LIMITS.map((limit) => (
            <li key={limit} className="flex gap-2 text-sm text-[var(--text)]">
              <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--rose-gold)]" />
              {limit}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-[var(--muted-text)]">Source: ml/research/CLAIMS_EVIDENCE_MATRIX.md (main LayerNet project).</p>
      </Panel>
    </section>
  );
}

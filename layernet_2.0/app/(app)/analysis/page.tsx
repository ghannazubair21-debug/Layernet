import type { Metadata } from "next";
import PageHeader from "@/components/PageHeader";
import Panel from "@/components/Panel";
import ScopeNote from "@/components/ScopeNote";
import TransactionForm from "@/components/analysis/TransactionForm";

export const metadata: Metadata = { title: "Analyze transaction" };

const STEPS = [
  ["Validate", "The form checks every field as you submit; the server checks them again and is the authority."],
  ["Score on the server", "The LayerNet rules baseline v1.1 computes a 0–100 priority score from amount, type, channel and UTC hour."],
  ["Save", "The transaction and its assessment are written together, in one database transaction, to your records."],
  ["Explain", "The result page lists every score contribution, the decision, and your account's behavioural context."],
];

export default function AnalysisPage() {
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Fraud analysis"
        title="Analyze a transaction"
        subtitle="Enter a transaction to have it validated, scored on the server by the rules baseline, and saved to your records."
      />
      <div className="grid gap-4 lg:grid-cols-12">
        <Panel title="Transaction details" className="ln-enter lg:col-span-7">
          <TransactionForm />
        </Panel>
        <div className="space-y-4 lg:col-span-5">
          <Panel title="What happens when you submit" className="ln-enter">
            <ol className="space-y-3">
              {STEPS.map(([title, text], index) => (
                <li key={title} className="flex gap-3">
                  <span className="ln-data flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--rose-tint)] text-xs font-semibold text-[var(--primary)]">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-sm font-medium text-[var(--text)]">{title}</p>
                    <p className="text-sm text-[var(--muted-text)]">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
          <ScopeNote className="ln-enter">
            The score is an uncalibrated heuristic priority, not a fraud probability. No trained machine-learning model is used
            for live scoring in this build; see <strong>ML research</strong> for the offline experiments.
          </ScopeNote>
        </div>
      </div>
    </section>
  );
}

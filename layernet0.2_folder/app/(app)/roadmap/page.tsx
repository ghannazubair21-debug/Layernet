import type { Metadata } from "next";
import { Bot, Briefcase, BrainCircuit, Download, LineChart, ShieldCheck, Users } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import ScopeNote from "@/components/ScopeNote";

export const metadata: Metadata = { title: "FYP-II roadmap" };

const PLANNED = [
  {
    icon: Briefcase,
    title: "Investigation & case management",
    text: "Analysts will open investigation cases from flagged transactions, link related records, assign owners and move each case through a full, audited lifecycle to a recorded disposition.",
  },
  {
    icon: Users,
    title: "Multi-workspace & role management",
    text: "Teams will work in separate workspaces with viewer, analyst, lead and admin roles, member invitations, and an audit trail of every permission change.",
  },
  {
    icon: Bot,
    title: "Gemini-powered investigation assistant",
    text: "A conversational assistant will help analysts review a case, sharing only the records they choose, with safe handling of model failures and blocked replies.",
  },
  {
    icon: BrainCircuit,
    title: "Transformer-based temporal intelligence",
    text: "An application-compatible temporal model will score live transactions from behavioural sequences, running beside the rules baseline in shadow mode before any use in decisions.",
  },
  {
    icon: LineChart,
    title: "Advanced analytics & model evaluation",
    text: "Multi-dataset evaluation, calibration studies, repeated-seed uncertainty and model monitoring dashboards will report how each model performs and drifts over time.",
  },
  {
    icon: Download,
    title: "Data export & management",
    text: "Authorised users will export records and reports and manage retention through an audited, admin-only deletion path. (Bulk import is already available under Bulk ingestion.)",
  },
  {
    icon: ShieldCheck,
    title: "Production-readiness & security hardening",
    text: "Single sign-on, shared rate limits, stricter content-security policy, accessibility audits and deployment checks will prepare the system for wider use.",
  },
];

export default function RoadmapPage() {
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Project"
        title="Planned for FYP-II"
        subtitle="Features scheduled for the remaining 60% of the project. They are descriptions of planned work, not working features of this prototype."
      />
      <ScopeNote>
        None of the items below is available in this FYP-I build, and nothing on this page is clickable. Several are already
        under development in the main LayerNet project and will be presented in FYP-II.
      </ScopeNote>
      <ul className="ln-enter-stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PLANNED.map(({ icon: Icon, title, text }) => (
          <li key={title} className="layernet-card flex flex-col gap-3 border-dashed p-5">
            <div className="flex items-center justify-between gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-[var(--surface-strong)] text-[var(--muted-text)]">
                <Icon aria-hidden="true" className="size-5" />
              </span>
              <span className="layernet-status !py-0.5 !text-[11px] text-[var(--muted-text)]">Planned · FYP-II</span>
            </div>
            <h2 className="text-sm font-semibold text-[var(--text)]">{title}</h2>
            <p className="text-sm text-[var(--muted-text)]">{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

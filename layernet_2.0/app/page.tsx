import Link from "next/link";
import { ArrowRight, Database, LayoutDashboard, ScanSearch, Server, ShieldCheck } from "lucide-react";
import BrandMark from "@/components/BrandMark";
import { getCurrentUser } from "@/lib/server/auth/currentUser";

const LAYERS = [
  {
    icon: ScanSearch,
    name: "Layer 1 — User interface & transaction input",
    detail: "Essential pages and navigation, a validated transaction entry form, clear error and success messages, responsive layout.",
  },
  {
    icon: Server,
    name: "Layer 2 — Backend & processing",
    detail: "Next.js API routes receive each transaction, validate it again on the server, and run the business logic.",
  },
  {
    icon: Database,
    name: "Layer 3 — Database & authentication",
    detail: "PostgreSQL schema with append-only records, sign-in with hashed passwords and server-side sessions, per-user data access.",
  },
  {
    icon: ShieldCheck,
    name: "Layer 4 — Basic fraud intelligence",
    detail: "The LayerNet rules baseline v1.1 scores every transaction on the server, with behavioural context and the initial ML research evidence.",
  },
  {
    icon: LayoutDashboard,
    name: "Layer 5 — Results & working prototype",
    detail: "Result explanation, dashboard, transaction history and basic analytics built only from saved records, plus automated tests.",
  },
];

export default async function LandingPage() {
  const current = await getCurrentUser();
  const signedIn = current.status === "signed-in";
  return (
    <div className="min-h-screen">
      <header className="bg-[var(--sidebar)]">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-6">
          <BrandMark className="size-8" />
          <span className="min-w-0">
            <span className="ln-display block text-lg leading-tight text-[var(--sidebar-text-strong)]">LayerNet</span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-[var(--rose-gold)]">FYP-I prototype · 40%</span>
          </span>
          <nav aria-label="Account" className="ml-auto flex items-center gap-2">
            {signedIn ? (
              <Link href="/dashboard" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
                Open dashboard <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            ) : (
              <>
                <Link href="/sign-in" className="rounded-lg px-3 py-2 text-sm text-[var(--sidebar-text-strong)] hover:bg-[var(--sidebar-hover)]">
                  Sign in
                </Link>
                <Link href="/sign-up" className="layernet-button layernet-button--primary px-4 py-2 text-sm">
                  Create account
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="ln-main" className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
        <section className="ln-enter max-w-3xl space-y-4">
          <p className="layernet-label layernet-accent">Final Year Project · Stage I (40%) working prototype</p>
          <h1 className="ln-display text-3xl text-[var(--text)] sm:text-4xl">
            AI-assisted fraud detection, built on a transparent and working foundation.
          </h1>
          <p className="text-base text-[var(--muted-text)]">
            LayerNet analyses financial transactions for fraud risk. This Stage I build demonstrates the complete working
            foundation: a transaction is entered, validated, processed on the server by the rules-based risk engine, saved
            to a PostgreSQL database, and reviewed through results, history, a dashboard and analytics.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link href={signedIn ? "/analysis" : "/sign-up"} className="layernet-button layernet-button--primary px-5 py-2.5 text-sm">
              {signedIn ? "Analyze a transaction" : "Create an account to start"} <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            {!signedIn && (
              <Link href="/sign-in" className="layernet-button px-5 py-2.5 text-sm">
                I already have an account
              </Link>
            )}
          </div>
          {current.status === "unavailable" ? (
            <p role="alert" className="rounded-lg bg-[var(--warning-tint)] px-4 py-3 text-sm text-[var(--warning-text)]">
              The database is currently unavailable, so sign-in will not work until it is configured. See the README.
            </p>
          ) : null}
        </section>

        <section aria-labelledby="layers-heading" className="mt-12">
          <h2 id="layers-heading" className="layernet-label mb-4">The five FYP-I layers in this build</h2>
          <ul className="ln-enter-stagger grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {LAYERS.map(({ icon: Icon, name, detail }) => (
              <li key={name} className="layernet-card flex gap-3.5 p-5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--rose-tint)] text-[var(--primary)]">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text)]">{name}</h3>
                  <p className="mt-1 text-sm text-[var(--muted-text)]">{detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-12 grid gap-4 md:grid-cols-2">
          <div className="layernet-card p-5">
            <h2 className="layernet-label">What the live score is</h2>
            <p className="mt-2 text-sm text-[var(--muted-text)]">
              Every live score comes from the LayerNet rules baseline v1.1: an explainable, uncalibrated 0–100 priority
              score with listed contributions. It is not a fraud probability, and no trained model is used for live scoring
              in this build.
            </p>
          </div>
          <div className="layernet-card p-5">
            <h2 className="layernet-label">What comes in FYP-II</h2>
            <p className="mt-2 text-sm text-[var(--muted-text)]">
              Investigation cases, multi-workspace roles, a Gemini-powered assistant, application-compatible Transformer
              inference, advanced analytics and export are planned for the remaining 60%. Signed-in users can read the full
              roadmap inside the app.
            </p>
          </div>
        </section>
      </main>
      <footer className="border-t border-[var(--border)] px-4 py-4 text-center text-xs text-[var(--muted-text)]">
        LayerNet FYP-I prototype · research and demonstration use only.
      </footer>
    </div>
  );
}

import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { ArrowRight, History, LogIn, ScanSearch, ShieldCheck } from "lucide-react";
import { authMode } from "@/lib/server/auth/mode";

const tiles = [
  {
    title: "Check a transaction",
    text: "Enter a card purchase and get a risk score from 0 to 1, a decision (Clear, Review or Block) and the reasons for it.",
    href: "/analysis",
    icon: ScanSearch,
  },
  {
    title: "Compared with the account's past",
    text: "The risk model looks at the account's earlier transactions and shows which ones made a difference.",
    href: "/analysis",
    icon: History,
  },
  {
    title: "Review and follow up",
    text: "Find saved transactions, open cases and keep notes for your team.",
    href: "/history",
    icon: ShieldCheck,
  },
];

/** True when sign-in is configured and nobody is signed in on this request. */
async function isSignedOut(): Promise<boolean> {
  if (authMode() !== "clerk") return false;
  const { userId } = await auth();
  return !userId;
}

export default async function Home() {
  const signedOut = await isSignedOut();
  return (
    <section className="space-y-8">
      <div className="ln-enter max-w-3xl space-y-4">
        <p className="layernet-label layernet-accent">Fraud checking for analysts · research prototype</p>
        <h1 className="ln-display text-4xl text-[var(--text)] sm:text-5xl">Welcome to LayerNet</h1>
        <p className="text-base text-[var(--muted-text)]">
          LayerNet helps an analyst spot unusual card transactions. A risk model compares each transaction with the
          account&apos;s earlier ones, gives it a risk score and explains why.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          {signedOut ? (
            <>
              <Link href="/sign-in" className="layernet-button layernet-button--primary px-5 py-2.5 text-sm">
                <LogIn aria-hidden="true" className="size-4" /> Sign in
              </Link>
              <Link href="/sign-up" className="layernet-button px-5 py-2.5 text-sm">
                Create an account
              </Link>
            </>
          ) : (
            <>
              <Link href="/dashboard" className="layernet-button layernet-button--primary px-5 py-2.5 text-sm">
                Open Dashboard <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
              <Link href="/analysis" className="layernet-button px-5 py-2.5 text-sm">
                Analyze a transaction
              </Link>
            </>
          )}
        </div>
      </div>

      <div className="ln-enter-stagger grid gap-4 md:grid-cols-3">
        {tiles.map(({ title, text, href, icon: Icon }) => (
          <Link
            key={title}
            href={signedOut ? "/sign-in" : href}
            className="layernet-card group p-6 transition-colors hover:border-[var(--rose-soft)]"
          >
            <span className="flex size-10 items-center justify-center rounded-lg bg-[var(--rose-tint)] text-[var(--primary)]">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <h2 className="mt-4 text-base font-semibold text-[var(--text)]">{title}</h2>
            <p className="mt-2 text-sm text-[var(--muted-text)]">{text}</p>
            <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              {signedOut ? "Sign in to open" : "Open"} <ArrowRight aria-hidden="true" className="size-3" />
            </span>
          </Link>
        ))}
      </div>

      <div className="ln-enter rounded-lg border border-[var(--rose-gold)]/40 border-l-4 border-l-[var(--rose-gold)] bg-[var(--rose-tint)] px-4 py-3.5">
        <p className="text-sm font-semibold text-[var(--text)]">Good to know</p>
        <p className="mt-1 text-sm text-[var(--muted-text)]">
          The risk model was built and tested only on synthetic (made-up) card data. Its score shows how unusual a
          transaction is; it is not the chance of fraud and not proof of fraud.
        </p>
      </div>
    </section>
  );
}

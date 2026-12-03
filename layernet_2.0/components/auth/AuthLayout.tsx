import Link from "next/link";
import BrandMark from "@/components/BrandMark";

/** Split layout for the public sign-in and sign-up pages. */
export default function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-[var(--sidebar)] p-10 lg:flex">
        <Link href="/" className="flex items-center gap-3">
          <BrandMark className="size-9" />
          <span>
            <span className="ln-display block text-xl text-[var(--sidebar-text-strong)]">LayerNet</span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-[var(--rose-gold)]">FYP-I prototype · 40%</span>
          </span>
        </Link>
        <div className="max-w-md space-y-4">
          <p className="ln-display text-3xl leading-tight text-[var(--sidebar-text-strong)]">
            Transparent transaction risk analysis, end to end.
          </p>
          <p className="text-sm text-[var(--sidebar-text)]">
            Enter a transaction, have it validated and scored on the server by the LayerNet rules baseline v1.1, saved to
            the database, and reviewed in your dashboard, history and analytics.
          </p>
        </div>
        <p className="text-xs text-[var(--sidebar-text)]">Final Year Project · Stage I demonstration build</p>
      </section>
      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-8 flex items-center gap-2 lg:hidden">
            <BrandMark className="size-7" />
            <span className="ln-display text-lg text-[var(--text)]">LayerNet</span>
          </Link>
          <h1 className="ln-display text-2xl text-[var(--text)]">{title}</h1>
          <p className="mb-6 mt-1 text-sm text-[var(--muted-text)]">{subtitle}</p>
          {children}
        </div>
      </section>
    </main>
  );
}

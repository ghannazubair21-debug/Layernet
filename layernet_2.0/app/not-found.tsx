import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="layernet-card max-w-md p-8 text-center">
        <p className="layernet-label layernet-accent">404</p>
        <h1 className="ln-display mt-2 text-2xl text-[var(--text)]">Page not found</h1>
        <p className="mt-2 text-sm text-[var(--muted-text)]">This page does not exist in the LayerNet FYP-I prototype.</p>
        <Link href="/dashboard" className="layernet-button layernet-button--primary mt-5 px-4 py-2 text-sm">
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}

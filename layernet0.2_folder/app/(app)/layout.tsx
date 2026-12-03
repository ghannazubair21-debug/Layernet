import { redirect } from "next/navigation";
import AppShell from "@/components/AppShell";
import { getCurrentUser } from "@/lib/server/auth/currentUser";

/** Every page in this group requires a valid session, verified against the database on the server. */
export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const current = await getCurrentUser();
  if (current.status === "signed-out") redirect("/sign-in");
  if (current.status === "unavailable") {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <div role="alert" className="layernet-card max-w-md p-6 text-center">
          <h1 className="ln-display text-xl text-[var(--text)]">Database unavailable</h1>
          <p className="mt-2 text-sm text-[var(--muted-text)]">
            The server could not reach its database, so your session could not be checked. Check the database configuration
            (see README) and reload this page.
          </p>
        </div>
      </main>
    );
  }
  return <AppShell user={{ displayName: current.user.displayName, email: current.user.email }}>{children}</AppShell>;
}

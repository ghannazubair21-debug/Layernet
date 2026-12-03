"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  FlaskConical,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Map as RoadmapIcon,
  Menu,
  Monitor,
  Moon,
  ScanSearch,
  Sun,
  X,
} from "lucide-react";
import BrandMark from "@/components/BrandMark";
import { readThemeMode, saveSettings, serverThemeMode, subscribeToSettings, type ThemeMode } from "@/components/theme";
import { apiRequest } from "@/lib/client/api";
import { cn } from "@/lib/utils";

/**
 * Application chassis adapted from the main project's components/AppShell.tsx:
 * the same plum sidebar, mobile drawer and theme control, with the FYP-I
 * essential navigation. Every link leads to a working page.
 */
type NavItem = { label: string; href: string; icon: typeof LayoutDashboard; also?: string[] };

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: "Overview", items: [{ label: "Dashboard", href: "/dashboard", icon: LayoutDashboard }] },
  {
    title: "Fraud analysis",
    items: [
      { label: "Analyze transaction", href: "/analysis", icon: ScanSearch },
      { label: "Bulk ingestion", href: "/batches", icon: Layers },
      { label: "Priority queue", href: "/suspicious", icon: ListOrdered },
      { label: "History", href: "/history", icon: History, also: ["/transactions"] },
      { label: "Analytics", href: "/analytics", icon: BarChart3 },
    ],
  },
  { title: "Integrations", items: [{ label: "API access", href: "/integrations", icon: KeyRound }] },
  { title: "Research", items: [{ label: "ML research", href: "/research", icon: FlaskConical }] },
  { title: "Project", items: [{ label: "FYP-II roadmap", href: "/roadmap", icon: RoadmapIcon }] },
];

function ThemeControl() {
  const theme = useSyncExternalStore(subscribeToSettings, readThemeMode, serverThemeMode);
  const options: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
    { mode: "system", label: "System", icon: Monitor },
    { mode: "light", label: "Light", icon: Sun },
    { mode: "dark", label: "Dark", icon: Moon },
  ];
  return (
    <div role="group" aria-label="Color theme" className="flex rounded-lg bg-[var(--sidebar-hover)] p-0.5">
      {options.map(({ mode, label, icon: Icon }) => (
        <button
          key={mode}
          type="button"
          aria-label={`${label} theme`}
          aria-pressed={theme === mode}
          onClick={() => saveSettings(mode)}
          className={cn(
            "flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs transition-colors",
            theme === mode
              ? "bg-[var(--sidebar)] text-[var(--sidebar-text-strong)] shadow-sm"
              : "text-[var(--sidebar-text)] hover:text-[var(--sidebar-text-strong)]",
          )}
        >
          <Icon aria-hidden="true" className="size-3.5" />
          <span className="hidden xl:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}

function AccountControl({ name, email, compact }: { name: string; email: string; compact: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await apiRequest("/api/auth/sign-out", { method: "POST" });
      // A full page load on purpose: it discards every cached signed-in page and re-runs the server session check.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/sign-in?signedOut=1");
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <div className={cn("rounded-lg bg-[var(--sidebar-hover)] p-2", compact && "p-1")}>
      {!compact && (
        <div className="mb-2 min-w-0 px-1">
          <p className="truncate text-sm font-medium text-[var(--sidebar-text-strong)]">{name}</p>
          <p className="truncate text-[11px] text-[var(--sidebar-text)]">{email}</p>
        </div>
      )}
      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        aria-label={compact ? "Sign out" : undefined}
        title={compact ? "Sign out" : undefined}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar)] hover:text-[var(--sidebar-text-strong)] disabled:opacity-60",
          compact && "justify-center px-0",
        )}
      >
        <LogOut aria-hidden="true" className="size-3.5" />
        {!compact && (busy ? "Signing out…" : "Sign out")}
      </button>
      {failed && !compact ? (
        <p role="alert" className="mt-1 px-1 text-[11px] text-[var(--sidebar-active)]">
          Sign-out failed. Try again.
        </p>
      ) : null}
    </div>
  );
}

function SidebarContent({
  pathname,
  compact,
  user,
  onNavigate,
}: {
  pathname: string;
  compact: boolean;
  user: { displayName: string; email: string };
  onNavigate?: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <Link
        href="/dashboard"
        onClick={onNavigate}
        className={cn("flex items-center gap-3 border-b border-white/10 px-4 py-5", compact && "justify-center px-2")}
      >
        <BrandMark className="size-8 shrink-0" />
        {!compact && (
          <span className="min-w-0">
            <span className="ln-display block text-lg leading-tight text-[var(--sidebar-text-strong)]">LayerNet</span>
            <span className="block text-[10px] uppercase tracking-[0.14em] text-[var(--rose-gold)]">FYP-I prototype · 40%</span>
          </span>
        )}
      </Link>

      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="mb-5">
            {!compact && (
              <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--sidebar-text)]/70">{group.title}</p>
            )}
            <ul className="space-y-0.5">
              {group.items.map(({ label, href, icon: Icon, also }) => {
                const active =
                  pathname === href || pathname.startsWith(`${href}/`) || Boolean(also?.some((prefix) => pathname.startsWith(prefix)));
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-label={compact ? label : undefined}
                      aria-current={active ? "page" : undefined}
                      title={compact ? label : undefined}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors",
                        compact && "justify-center px-0",
                        active
                          ? "bg-[var(--sidebar-hover)] font-medium text-[var(--sidebar-active)]"
                          : "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text-strong)]",
                      )}
                    >
                      {active && (
                        <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-[var(--sidebar-active)]" />
                      )}
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      {!compact && <span>{label}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className={cn("space-y-3 border-t border-white/10 px-3 py-4", compact && "px-2")}>
        <AccountControl name={user.displayName} email={user.email} compact={compact} />
        {!compact && <ThemeControl />}
      </div>
    </div>
  );
}

/** Lightweight focus trap for the mobile drawer. */
function useFocusTrap(active: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const node = ref.current;
    if (!node) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(node.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'));
    focusables()[0]?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = "";
      previous?.focus();
    };
  }, [active, onClose]);
  return ref;
}

export default function AppShell({ children, user }: { children: React.ReactNode; user: { displayName: string; email: string } }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = useCallback(() => setMobileOpen(false), []);

  // Close the mobile drawer whenever the route changes (state adjusted during render).
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setMobileOpen(false);
  }
  const mobileRef = useFocusTrap(mobileOpen, closeMobile);

  return (
    <div className="min-h-screen">
      <a
        href="#ln-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-[var(--primary)] focus:px-4 focus:py-2 focus:text-[var(--primary-foreground)]"
      >
        Skip to content
      </a>

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-16 bg-[var(--sidebar)] md:block lg:w-60">
        <div className="hidden h-full lg:block">
          <SidebarContent pathname={pathname} compact={false} user={user} />
        </div>
        <div className="h-full lg:hidden">
          <SidebarContent pathname={pathname} compact user={user} />
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-3 bg-[var(--sidebar)] px-4 py-3 md:hidden">
        <button
          type="button"
          aria-label="Open navigation"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen(true)}
          className="rounded-lg p-2 text-[var(--sidebar-text-strong)] transition-colors hover:bg-[var(--sidebar-hover)]"
        >
          <Menu aria-hidden="true" className="size-5" />
        </button>
        <Link href="/dashboard" className="flex items-center gap-2">
          <BrandMark className="size-6" />
          <span className="ln-display text-base text-[var(--sidebar-text-strong)]">LayerNet</span>
        </Link>
        <span className="ml-auto text-[10px] uppercase tracking-[0.14em] text-[var(--rose-gold)]">FYP-I</span>
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" onClick={closeMobile} className="ln-fade absolute inset-0 bg-black/50" />
          <div ref={mobileRef} className="ln-drawer absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-[var(--sidebar)] shadow-2xl">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={closeMobile}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text-strong)]"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
            <SidebarContent pathname={pathname} compact={false} user={user} onNavigate={closeMobile} />
          </div>
        </div>
      )}

      <div className="flex min-h-screen flex-col md:pl-16 lg:pl-60">
        <main id="ln-main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
        <footer className="border-t border-[var(--border)] px-4 py-4 sm:px-6 lg:px-8">
          <p className="text-xs text-[var(--muted-text)]">
            LayerNet FYP-I prototype (40%) · live scores come from the rules baseline v1.1 and are uncalibrated priorities, not
            fraud probabilities · no trained model is used for live scoring.
          </p>
        </footer>
      </div>
    </div>
  );
}

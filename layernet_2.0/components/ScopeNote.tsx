import { cn } from "@/lib/utils";

/** Rose-gold note used for honest scope and method statements. */
export default function ScopeNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-lg border-l-2 border-[var(--rose-gold)] bg-[var(--rose-tint)] px-4 py-3 text-sm text-[var(--muted-text)]", className)}>
      {children}
    </div>
  );
}

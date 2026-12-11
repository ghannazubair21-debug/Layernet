import React from "react";
import { cn } from "@/lib/utils";

export type RiskLevel = "Low" | "Medium" | "High";

const RISK_STYLES: Record<RiskLevel, string> = {
  Low: "bg-[var(--success-tint)] text-[var(--success-text)]",
  Medium: "bg-[var(--warning-tint)] text-[var(--warning-text)]",
  High: "bg-[var(--danger-tint)] text-[var(--danger-text)]",
};

const DOT_STYLES: Record<RiskLevel, string> = {
  Low: "bg-[var(--success)]",
  Medium: "bg-[var(--warning)]",
  High: "bg-[var(--danger)]",
};

/** Semantic risk pill. Label text is a pinned test contract — keep Low/Medium/High verbatim. null = not scored. */
export default function RiskBadge({ risk, className }: { risk: RiskLevel | null; className?: string }) {
  if (risk === null) {
    return (
      <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-strong)] px-2.5 py-0.5 text-xs font-semibold text-[var(--muted-text)]", className)}>
        Not scored
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        RISK_STYLES[risk],
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", DOT_STYLES[risk])} />
      {risk}
    </span>
  );
}

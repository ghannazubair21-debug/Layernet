"use client";

import Link from "next/link";
import { LogIn } from "lucide-react";
import { Show, UserButton, useUser } from "@clerk/nextjs";
import { cn } from "@/lib/utils";

/** Signed-in account menu (sign out, profile) or a sign-in link, in the sidebar footer. */
export default function AccountControl({ compact }: { compact: boolean }) {
  const { user } = useUser();
  return (
    <>
      <Show when="signed-in">
        <div className={cn("flex items-center gap-2 px-1", compact && "justify-center px-0")}>
          <UserButton />
          {!compact && (
            <span className="min-w-0 truncate text-xs text-[var(--sidebar-text-strong)]">
              {user?.fullName || user?.username || "Signed in"}
            </span>
          )}
        </div>
      </Show>
      <Show when="signed-out">
        <Link
          href="/sign-in"
          aria-label={compact ? "Sign in" : undefined}
          className={cn(
            "flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text-strong)]",
            compact && "justify-center px-0",
          )}
        >
          <LogIn aria-hidden="true" className="size-4 shrink-0" />
          {!compact && <span>Sign in</span>}
        </Link>
      </Show>
    </>
  );
}

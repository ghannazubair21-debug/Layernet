"use client";

import { useState } from "react";
import Link from "next/link";
import { LogIn, UserPlus } from "lucide-react";
import { ApiError, apiRequest } from "@/lib/client/api";
import { fieldErrors } from "@/lib/validation/fieldErrors";
import { SignInSchema, SignUpSchema } from "@/lib/validation/auth";

const inputClass =
  "mt-1.5 block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] transition-colors placeholder:text-[var(--muted-text)] hover:border-[var(--rose-soft)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20 aria-[invalid=true]:border-[var(--danger)]";

/** Only same-site relative paths are accepted as a post-sign-in destination (no open redirect). */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/dashboard";
  return value;
}

type Mode = "sign-in" | "sign-up";

export default function AuthForm({ mode, next, notice }: { mode: Mode; next?: string; notice?: string }) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const isSignUp = mode === "sign-up";

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFormError("");
    const values = isSignUp ? { displayName, email, password } : { email, password };
    const parsed = (isSignUp ? SignUpSchema : SignInSchema).safeParse(values);
    if (!parsed.success) {
      const found = fieldErrors(parsed.error);
      setErrors(found);
      const first = ["displayName", "email", "password"].find((key) => found[key]);
      if (first) document.getElementById(`auth-${first}`)?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await apiRequest(isSignUp ? "/api/auth/sign-up" : "/api/auth/sign-in", { method: "POST", body: values });
      // Full navigation so the server layout reads the new session cookie.
      window.location.assign(safeNextPath(next));
    } catch (error) {
      if (error instanceof ApiError) {
        const issues = Object.fromEntries(error.issues.map((issue) => [issue.path, issue.message]));
        if (Object.keys(issues).length) setErrors(issues);
        setFormError(error.message);
      } else {
        setFormError("Something went wrong. Try again.");
      }
      setBusy(false);
    }
  }

  const field = (key: "displayName" | "email" | "password", label: string, input: React.ReactNode, hint?: string) => (
    <div>
      <label htmlFor={`auth-${key}`} className="text-sm font-medium text-[var(--text)]">
        {label} <span aria-hidden="true" className="text-[var(--primary)]">*</span>
      </label>
      {input}
      {hint ? (
        <p id={`hint-auth-${key}`} className="mt-1.5 text-xs text-[var(--muted-text)]">
          {hint}
        </p>
      ) : null}
      {errors[key] ? (
        <p id={`err-auth-${key}`} className="mt-1.5 text-xs font-medium text-[var(--danger)]">
          {errors[key]}
        </p>
      ) : null}
    </div>
  );

  const describedBy = (key: string, hint?: boolean) =>
    [hint ? `hint-auth-${key}` : "", errors[key] ? `err-auth-${key}` : ""].filter(Boolean).join(" ") || undefined;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {notice ? (
        <p role="status" className="rounded-lg bg-[var(--success-tint)] px-4 py-3 text-sm text-[var(--success-text)]">
          {notice}
        </p>
      ) : null}
      {isSignUp &&
        field(
          "displayName",
          "Full name",
          <input
            id="auth-displayName"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            aria-required="true"
            aria-invalid={Boolean(errors.displayName)}
            aria-describedby={describedBy("displayName")}
            className={inputClass}
          />,
        )}
      {field(
        "email",
        "Email",
        <input
          id="auth-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          aria-required="true"
          aria-invalid={Boolean(errors.email)}
          aria-describedby={describedBy("email")}
          className={inputClass}
        />,
      )}
      {field(
        "password",
        "Password",
        <input
          id="auth-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={isSignUp ? "new-password" : "current-password"}
          aria-required="true"
          aria-invalid={Boolean(errors.password)}
          aria-describedby={describedBy("password", isSignUp)}
          className={inputClass}
        />,
        isSignUp ? "At least 10 characters, with at least one letter and one number." : undefined,
      )}
      {formError ? (
        <p role="alert" className="rounded-lg bg-[var(--danger-tint)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {formError}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className="layernet-button layernet-button--primary w-full px-5 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-60">
        {isSignUp ? <UserPlus aria-hidden="true" className="size-4" /> : <LogIn aria-hidden="true" className="size-4" />}
        {busy ? (isSignUp ? "Creating account…" : "Signing in…") : isSignUp ? "Create account" : "Sign in"}
      </button>
      <p className="text-center text-sm text-[var(--muted-text)]">
        {isSignUp ? "Already have an account? " : "New to LayerNet? "}
        <Link
          href={isSignUp ? `/sign-in${next ? `?next=${encodeURIComponent(next)}` : ""}` : `/sign-up${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="font-medium text-[var(--primary)] hover:text-[var(--primary-hover)]"
        >
          {isSignUp ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}

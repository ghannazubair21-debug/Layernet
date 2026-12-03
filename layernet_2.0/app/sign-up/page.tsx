import type { Metadata } from "next";
import AuthForm from "@/components/auth/AuthForm";
import AuthLayout from "@/components/auth/AuthLayout";

export const metadata: Metadata = { title: "Create account" };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  return (
    <AuthLayout title="Create an account" subtitle="Accounts are stored in this prototype's own database. Each account sees only its own transactions.">
      <AuthForm mode="sign-up" next={next} />
    </AuthLayout>
  );
}

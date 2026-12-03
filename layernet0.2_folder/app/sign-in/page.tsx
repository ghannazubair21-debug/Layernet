import type { Metadata } from "next";
import AuthForm from "@/components/auth/AuthForm";
import AuthLayout from "@/components/auth/AuthLayout";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const notice = params.signedOut === "1" ? "You have been signed out." : undefined;
  return (
    <AuthLayout title="Sign in" subtitle="Use your LayerNet prototype account.">
      <AuthForm mode="sign-in" next={next} notice={notice} />
    </AuthLayout>
  );
}

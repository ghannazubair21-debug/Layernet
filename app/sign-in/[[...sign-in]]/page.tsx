import { SignIn } from "@clerk/nextjs";
import { authMode } from "@/lib/server/auth/mode";

export const metadata = { title: "Sign in | LayerNet" };

export default function SignInPage() {
  if (authMode() !== "clerk") {
    return <p className="text-sm text-[var(--muted-text)]">Sign-in is not configured on this server.</p>;
  }
  return (
    <div className="flex justify-center py-10">
      <SignIn />
    </div>
  );
}

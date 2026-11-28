import { SignUp } from "@clerk/nextjs";
import { authMode } from "@/lib/server/auth/mode";

export const metadata = { title: "Create account | LayerNet" };

export default function SignUpPage() {
  if (authMode() !== "clerk") {
    return <p className="text-sm text-[var(--muted-text)]">Sign-up is not configured on this server.</p>;
  }
  return (
    <div className="flex justify-center py-10">
      <SignUp />
    </div>
  );
}

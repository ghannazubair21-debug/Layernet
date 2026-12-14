import InviteAcceptance from "@/components/members/InviteAcceptance";
import { authMode } from "@/lib/server/auth/mode";

export const metadata = { title: "Join a workspace | LayerNet" };

/**
 * `/invite#<token>` (Milestone B A7). Public, so a signed-out visitor keeps the
 * link while signing in; the page holds no data and accepting needs a session
 * (`POST /api/invitations/accept` is protected like every API route).
 */
export default function InvitePage() {
  if (authMode() !== "clerk") {
    return <p className="text-sm text-[var(--muted-text)]">Invitations need sign-in, which is not configured on this server.</p>;
  }
  return <InviteAcceptance />;
}

/**
 * Content-Security-Policy additions needed for Clerk sign-in, kept to the
 * minimum the hosted components use. Clerk's own default policy also allows
 * any https: script, Stripe and Google Maps; LayerNet does not need those.
 *
 * The Frontend API origin is decoded from the publishable key, which is public
 * by design (pk_test_/pk_live_ + base64 of "<host>$").
 */
export function clerkFrontendApiOrigin(publishableKey: string | undefined): string | null {
  const match = publishableKey?.match(/^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/);
  if (!match) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return null;
  }
  const host = decoded.replace(/\$$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : null;
}

export interface ClerkCspSources {
  script: string[];
  connect: string[];
  img: string[];
  frame: string[];
  worker: string[];
}

const CLOUDFLARE_CHALLENGES = "https://challenges.cloudflare.com"; // bot protection on sign-up
const CLERK_IMAGES = "https://img.clerk.com"; // avatars
const CLERK_PROTECT = "https://*.protect.clerk.com"; // Clerk bot-protection checks

export function clerkCspSources(publishableKey: string | undefined): ClerkCspSources {
  const fapi = clerkFrontendApiOrigin(publishableKey);
  if (!fapi) return { script: [], connect: [], img: [], frame: [], worker: [] };
  return {
    script: [fapi, CLOUDFLARE_CHALLENGES, CLERK_PROTECT],
    connect: [fapi, CLERK_PROTECT],
    img: [CLERK_IMAGES],
    frame: [CLOUDFLARE_CHALLENGES],
    worker: ["'self'", "blob:"],
  };
}

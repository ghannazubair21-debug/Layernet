import { NextResponse, type NextRequest } from "next/server";

/**
 * Request gate (Next.js 16 Proxy). This is the first, optimistic check: it only
 * looks for the session cookie. Every protected page re-verifies the session
 * against the database in app/(app)/layout.tsx, and every API route does so in
 * lib/server/http/responses.ts, so a mistake here cannot by itself expose data.
 *
 * Public: the landing page, sign-in, sign-up, the auth APIs and the health check.
 * /api/v1/* is passed through: those routes require an API key themselves.
 */
const SESSION_COOKIE = "layernet_session";
const PUBLIC_PAGES = new Set(["/", "/sign-in", "/sign-up"]);
const PUBLIC_APIS = ["/api/auth/sign-in", "/api/auth/sign-up", "/api/auth/sign-out", "/api/health"];

/** The external ingestion API authenticates with API keys inside each route, not with the session cookie. */
const API_KEY_PREFIX = "/api/v1/";

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PAGES.has(pathname) || PUBLIC_APIS.includes(pathname) || pathname.startsWith(API_KEY_PREFIX)) return NextResponse.next();
  if (request.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const signIn = new URL("/sign-in", request.url);
  signIn.searchParams.set("next", pathname);
  return NextResponse.redirect(signIn);
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|favicon.ico|[^?]*\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico)).*)",
  ],
};

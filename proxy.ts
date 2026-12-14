import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { authMode, isLoopbackHost } from "@/lib/server/auth/mode";

/**
 * Request gate (Next.js 16 Proxy). This is the first, optimistic check; every
 * API route handler checks the session and workspace permissions again on the
 * server, so a mistake here cannot by itself expose data.
 *
 * Public: the landing page, the sign-in/sign-up flows and `/invite` (the
 * invitation link page holds no data; it keeps the link while a signed-out
 * visitor signs in, Milestone B A7). Everything else needs a Clerk session,
 * including the accept API. API requests get JSON 401 instead of a redirect.
 */
const underPrefix = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
export const isPublicPath = (pathname: string) =>
  pathname === "/" || pathname === "/invite" || underPrefix(pathname, "/sign-in") || underPrefix(pathname, "/sign-up");
const isPublicRoute = ({ nextUrl: { pathname } }: NextRequest) => isPublicPath(pathname);
const isApiRoute = ({ nextUrl: { pathname } }: NextRequest) => underPrefix(pathname, "/api");

const clerkGate = clerkMiddleware(async (auth, request) => {
  if (isPublicRoute(request)) return;
  const session = await auth();
  if (session.userId) return;
  if (isApiRoute(request)) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  return session.redirectToSignIn({ returnBackUrl: browserFacingUrl(request) });
}, { signInUrl: "/sign-in", signUpUrl: "/sign-up" });

function failClosed(request: NextRequest) {
  if (isPublicRoute(request)) return NextResponse.next();
  const body = { error: "Authentication is not configured on this server." };
  return isApiRoute(request)
    ? NextResponse.json(body, { status: 503 })
    : new NextResponse(body.error, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  const mode = authMode();
  if (mode === "test-bypass") {
    // Dev-server-only test mode, and only for requests addressed to this machine.
    return isLoopbackHost(request.headers.get("host")) ? NextResponse.next() : failClosed(request);
  }
  if (mode === "unconfigured") return failClosed(request);
  return Promise.resolve(clerkGate(request, event)).then((response) => keepSelfRewriteInternal(request, response));
}

/**
 * The URL the browser actually used, for "return here after sign-in". The dev
 * and start scripts bind 127.0.0.1, but Next hands the proxy `localhost` URLs;
 * returning a 127.0.0.1 visitor to localhost would lose the session cookie
 * (cookies are per host) and loop through sign-in. Only a swap between two
 * loopback names is made, so a request's Host header can never redirect
 * anyone to another site.
 */
export function browserFacingUrl(request: NextRequest): string {
  const host = request.headers.get("host");
  const url = new URL(request.url);
  if (host && host !== url.host && isLoopbackHost(url.host) && isLoopbackHost(host)) {
    return new URL(`${url.pathname}${url.search}`, `${url.protocol}//${host}`).toString();
  }
  return request.url;
}

/**
 * Clerk turns "continue" into a rewrite to the request's own absolute URL,
 * carrying its auth state in request-header overrides. When the server binds
 * to 127.0.0.1 (as the dev and start scripts do), Next hands the proxy
 * `localhost` URLs but compares rewrites against `127.0.0.1`, so it treats the
 * rewrite as external and proxies the request to itself until it times out.
 *
 * A rewrite to exactly the requested URL means "continue", so it is turned back
 * into a plain continue. The request-header overrides Clerk set are kept (Next
 * applies them to continues too). Any other rewrite is left untouched.
 */
export function keepSelfRewriteInternal<T extends Response | null | undefined | void>(request: NextRequest, response: T): T {
  const rewrite = response?.headers.get("x-middleware-rewrite");
  if (!response || !rewrite) return response;
  let target: URL;
  try {
    target = new URL(rewrite);
  } catch {
    return response;
  }
  const { nextUrl } = request;
  if (target.origin === nextUrl.origin && target.pathname === nextUrl.pathname && target.search === nextUrl.search) {
    response.headers.delete("x-middleware-rewrite");
    response.headers.set("x-middleware-next", "1");
  }
  return response;
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes.
    "/(api|trpc)(.*)",
  ],
};

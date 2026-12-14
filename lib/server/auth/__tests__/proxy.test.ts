// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import { browserFacingUrl, isPublicPath, keepSelfRewriteInternal } from "@/proxy";

const request = (url: string) => new NextRequest(url);
const rewriteTo = (url: string) => {
  const response = NextResponse.rewrite(new URL(url));
  response.headers.set("x-middleware-request-x-clerk-auth-status", "signed-out");
  return response;
};

describe("keepSelfRewriteInternal", () => {
  it("turns Clerk's rewrite-to-self into a plain continue and keeps its request headers", () => {
    const response = keepSelfRewriteInternal(request("http://localhost:3000/sign-in?x=1"), rewriteTo("http://localhost:3000/sign-in?x=1"));
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-request-x-clerk-auth-status")).toBe("signed-out");
  });

  it("leaves a rewrite to a different path alone", () => {
    const response = keepSelfRewriteInternal(request("http://localhost:3000/a"), rewriteTo("http://localhost:3000/b"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/b");
  });

  it("leaves a rewrite with a different query alone", () => {
    const response = keepSelfRewriteInternal(request("http://localhost:3000/a?x=1"), rewriteTo("http://localhost:3000/a?x=2"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost:3000/a?x=2");
  });

  it("leaves a rewrite to another origin alone", () => {
    const response = keepSelfRewriteInternal(request("http://localhost:3000/a"), rewriteTo("https://example.com/a"));
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://example.com/a");
  });

  it("passes redirects and empty results through unchanged", () => {
    const redirect = NextResponse.redirect("http://localhost:3000/sign-in");
    expect(keepSelfRewriteInternal(request("http://localhost:3000/a"), redirect)).toBe(redirect);
    expect(keepSelfRewriteInternal(request("http://localhost:3000/a"), undefined)).toBeUndefined();
  });
});

describe("browserFacingUrl", () => {
  const withHost = (url: string, host: string) => new NextRequest(url, { headers: { host } });

  it("returns a 127.0.0.1 visitor to 127.0.0.1, keeping path and query", () => {
    expect(browserFacingUrl(withHost("http://localhost:3000/settings?tab=data", "127.0.0.1:3000"))).toBe("http://127.0.0.1:3000/settings?tab=data");
  });

  it("never follows a non-loopback Host header", () => {
    expect(browserFacingUrl(withHost("http://localhost:3000/settings", "evil.example"))).toBe("http://localhost:3000/settings");
    expect(browserFacingUrl(withHost("https://app.example/settings", "127.0.0.1:3000"))).toBe("https://app.example/settings");
  });
});

describe("isPublicPath", () => {
  it("keeps the invitation page public but not the accept API or any other page", () => {
    expect(isPublicPath("/invite")).toBe(true);
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/sign-in/factor-one")).toBe(true);
    expect(isPublicPath("/invite/extra")).toBe(false);
    expect(isPublicPath("/api/invitations/accept")).toBe(false);
    expect(isPublicPath("/api/workspace/invitations")).toBe(false);
    expect(isPublicPath("/settings")).toBe(false);
    expect(isPublicPath("/invited")).toBe(false);
  });
});

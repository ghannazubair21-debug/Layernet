// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import { keepSelfRewriteInternal } from "@/proxy";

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
